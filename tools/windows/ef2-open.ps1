param(
    [Parameter(Mandatory = $true)]
    [string]$Target,

    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

function ConvertTo-UrlSafeBase64 {
    param([byte[]]$Bytes)
    $b64 = [Convert]::ToBase64String($Bytes)
    return $b64.Replace('+', '-').Replace('/', '_').TrimEnd('=')
}

function Build-GopeedCreateUri {
    param([string]$TaskUrl)
    $payloadObj = @{ req = @{ url = $TaskUrl } }
    $json = $payloadObj | ConvertTo-Json -Depth 4 -Compress
    $jsonBytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $paramsB64 = [Convert]::ToBase64String($jsonBytes)
    $escaped = [System.Uri]::EscapeDataString($paramsB64)
    return "gopeed:///create?params=$escaped"
}

function Decode-Ef2BytesToUtf8Text {
    param([byte[]]$Raw)
    if ($Raw.Length -ge 2) {
        if ($Raw[0] -eq 0xFF -and $Raw[1] -eq 0xFE) {
            return [System.Text.Encoding]::Unicode.GetString($Raw, 2, $Raw.Length - 2)
        }
        if ($Raw[0] -eq 0xFE -and $Raw[1] -eq 0xFF) {
            return [System.Text.Encoding]::BigEndianUnicode.GetString($Raw, 2, $Raw.Length - 2)
        }
    }

    $start = 0
    if ($Raw.Length -ge 3 -and $Raw[0] -eq 0xEF -and $Raw[1] -eq 0xBB -and $Raw[2] -eq 0xBF) {
        $start = 3
    }

    try {
        $strictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
        return $strictUtf8.GetString($Raw, $start, $Raw.Length - $start)
    } catch {
        # Fallback for legacy Chinese Windows IDM .ef2 exports (GB18030) or local ANSI.
        try {
            $gb18030 = [System.Text.Encoding]::GetEncoding(54936)
            return $gb18030.GetString($Raw)
        } catch {
            return [System.Text.Encoding]::Default.GetString($Raw)
        }
    }
}

function Launch-GopeedUri {
    param([string]$Uri)
    if ($DryRun) {
        Write-Output $Uri
        return
    }
    Start-Process -FilePath $Uri
}

function Serve-Ef2OnceAndLaunch {
    param(
        [byte[]]$Utf8Bytes,
        [string]$FileName
    )

    $tokenBytes = New-Object byte[] 16
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($tokenBytes)
    } finally {
        $rng.Dispose()
    }
    $token = -join ($tokenBytes | ForEach-Object { $_.ToString('x2') })

    $safeFileName = $FileName
    if (-not $safeFileName.ToLowerInvariant().EndsWith('.ef2')) {
        $safeFileName = "$safeFileName.ef2"
    }
    $expectedPath = "/$token/$([System.Uri]::EscapeDataString($safeFileName))"

    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
    $listener.Start()
    try {
        $port = ([System.Net.IPEndPoint]$listener.LocalEndpoint).Port
        $localUrl = "http://127.0.0.1:${port}${expectedPath}"
        $deepLink = Build-GopeedCreateUri -TaskUrl $localUrl

        Launch-GopeedUri -Uri $deepLink
        if ($DryRun) {
            return
        }

        $deadline = [DateTime]::UtcNow.AddSeconds(120)
        $served = $false
        $graceUntil = [DateTime]::MaxValue

        while ([DateTime]::UtcNow -lt $deadline) {
            if ($served -and [DateTime]::UtcNow -ge $graceUntil) {
                break
            }
            if (-not $listener.Pending()) {
                Start-Sleep -Milliseconds 50
                continue
            }

            $client = $listener.AcceptTcpClient()
            try {
                $client.ReceiveTimeout = 5000
                $client.SendTimeout = 10000
                $stream = $client.GetStream()
                $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
                $requestLine = $reader.ReadLine()
                if (-not $requestLine) {
                    continue
                }
                while ($true) {
                    $hdrLine = $reader.ReadLine()
                    if ([string]::IsNullOrEmpty($hdrLine)) {
                        break
                    }
                }

                $parts = $requestLine.Split(' ')
                $method = if ($parts.Length -ge 1) { $parts[0].ToUpperInvariant() } else { '' }
                $reqPath = if ($parts.Length -ge 2) { $parts[1].Split('?')[0] } else { '' }

                if (($method -eq 'GET' -or $method -eq 'HEAD') -and $reqPath.StartsWith("/$token/", [System.StringComparison]::OrdinalIgnoreCase)) {
                    $headerText = "HTTP/1.1 200 OK`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($Utf8Bytes.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
                    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headerText)
                    $stream.Write($headerBytes, 0, $headerBytes.Length)
                    if ($method -eq 'GET') {
                        $stream.Write($Utf8Bytes, 0, $Utf8Bytes.Length)
                        $served = $true
                        $graceUntil = [DateTime]::UtcNow.AddSeconds(3)
                    }
                    $stream.Flush()
                } else {
                    $notFound = [System.Text.Encoding]::ASCII.GetBytes("HTTP/1.1 404 Not Found`r`nContent-Length: 0`r`nConnection: close`r`n`r`n")
                    $stream.Write($notFound, 0, $notFound.Length)
                    $stream.Flush()
                }
            } catch {
                # Ignore transient client disconnects while waiting for Gopeed.
            } finally {
                $client.Close()
            }
        }
    } finally {
        $listener.Stop()
    }
}

$trimmed = $Target.Trim().Trim('"')
if (-not $trimmed) {
    exit 0
}

# 1. Forward ef2:// URI directly to Gopeed Create Task dialog.
if ($trimmed.ToLowerInvariant().StartsWith('ef2://')) {
    $uri = Build-GopeedCreateUri -TaskUrl $trimmed
    Launch-GopeedUri -Uri $uri
    exit 0
}

# 2. Local .ef2 file path.
if (-not (Test-Path -LiteralPath $trimmed -PathType Leaf)) {
    exit 1
}

$fullPath = (Resolve-Path -LiteralPath $trimmed).ProviderPath
$rawBytes = [System.IO.File]::ReadAllBytes($fullPath)
$decodedText = Decode-Ef2BytesToUtf8Text -Raw $rawBytes
$utf8Bytes = [System.Text.Encoding]::UTF8.GetBytes($decodedText)
$fileName = [System.IO.Path]::GetFileName($fullPath)
$stem = [System.IO.Path]::GetFileNameWithoutExtension($fullPath)

# Small .ef2 files fit safely inside a gopeed:///create deep link with zero local socket.
if ($utf8Bytes.Length -le 1200) {
    $b64 = ConvertTo-UrlSafeBase64 -Bytes $utf8Bytes
    $ef2Uri = if ($stem) {
        "ef2://${b64}?name=$([System.Uri]::EscapeDataString($stem))"
    } else {
        "ef2://${b64}"
    }
    $deepLink = Build-GopeedCreateUri -TaskUrl $ef2Uri
    Launch-GopeedUri -Uri $deepLink
    exit 0
}

# Larger .ef2 files are served once over a temporary loopback-only HTTP endpoint.
Serve-Ef2OnceAndLaunch -Utf8Bytes $utf8Bytes -FileName $fileName
