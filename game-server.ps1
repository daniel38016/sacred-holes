# Serves the dist folder next to this script at http://127.0.0.1:<port>/gta7/ and opens the browser.
# Started by the .bat file. Needs only the Windows PowerShell 5.1 built into Windows 10 and 11.
# TcpListener, not HttpListener: HttpListener needs administrator rights to listen on 127.0.0.1.

param([switch]$NoBrowser)

$ErrorActionPreference = 'Stop'

# The browser keeps settings and saves per port, so the same port must be used whenever it is free.
$ports = @(47170..47189) + 0
$idPath = '/gta7-launcher-id'

$worker = {
    param($listener, [string]$root, [string]$idPath, [string]$id)

    $ErrorActionPreference = 'Stop'
    $types = @{
        '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
        '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.map' = 'application/json; charset=utf-8'
        '.webmanifest' = 'application/manifest+json; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8'
        '.wasm' = 'application/wasm'; '.glb' = 'model/gltf-binary'; '.gltf' = 'model/gltf+json'; '.ktx2' = 'image/ktx2'
        '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.webp' = 'image/webp'; '.avif' = 'image/avif'
        '.gif' = 'image/gif'; '.svg' = 'image/svg+xml'; '.ico' = 'image/x-icon'
        '.m4a' = 'audio/mp4'; '.mp3' = 'audio/mpeg'; '.ogg' = 'audio/ogg'; '.opus' = 'audio/ogg'; '.wav' = 'audio/wav'
        '.flac' = 'audio/flac'; '.mp4' = 'video/mp4'; '.webm' = 'video/webm'
        '.woff' = 'font/woff'; '.woff2' = 'font/woff2'; '.ttf' = 'font/ttf'
    }

    # Returns the full path of a servable file, or nothing.
    function Find-GameFile([string]$path) {
        if (-not $path.StartsWith('/gta7/', [StringComparison]::Ordinal)) { return }
        $relative = $path.Substring(6)
        if ($relative -eq '') { $relative = 'index.html' }
        # A colon could name another drive or a hidden NTFS stream.
        if ($relative.IndexOfAny([char[]]":`0") -ge 0) { return }
        $full = [IO.Path]::GetFullPath($root + '\' + $relative)
        if (-not $full.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) { return }
        if ([IO.File]::Exists($full)) { return $full }
    }

    while ($true) {
        $client = $null
        $body = $null
        try {
            $client = $listener.AcceptTcpClient()
            $client.ReceiveTimeout = 10000
            $client.SendTimeout = 60000
            $stream = $client.GetStream()
            $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::ASCII)
            $request = $reader.ReadLine()
            if (-not $request) { continue }
            while ($reader.ReadLine()) { }

            $method, $target, $null = $request.Split(' ')
            $status = '404 Not Found'
            $type = 'text/plain; charset=utf-8'
            $extra = ''
            $body = New-Object IO.MemoryStream(, [Text.Encoding]::UTF8.GetBytes('Not found'))
            if ($method -ne 'GET' -and $method -ne 'HEAD') {
                $status = '405 Method Not Allowed'
                $extra = "Allow: GET, HEAD`r`n"
            }
            else {
                $path = [Uri]::UnescapeDataString($target.Split('?')[0])
                if ($path -eq '/' -or $path -eq '/gta7') {
                    $status = '302 Found'
                    $extra = "Location: /gta7/`r`n"
                }
                elseif ($path -eq $idPath) {
                    $status = '200 OK'
                    $body = New-Object IO.MemoryStream(, [Text.Encoding]::ASCII.GetBytes($id))
                }
                else {
                    $file = $null
                    try { $file = Find-GameFile $path } catch { }
                    if ($file) {
                        $body = New-Object IO.FileStream($file, 'Open', 'Read', 'ReadWrite, Delete')
                        $status = '200 OK'
                        $type = $types[[IO.Path]::GetExtension($file).ToLowerInvariant()]
                        if (-not $type) { $type = 'application/octet-stream' }
                    }
                }
            }

            # no-cache: a newer build on the same port must not get files cached from an older one.
            $head = "HTTP/1.1 $status`r`nContent-Type: $type`r`nContent-Length: $($body.Length)`r`n" +
                "Cache-Control: no-cache`r`nX-Content-Type-Options: nosniff`r`n${extra}Connection: close`r`n`r`n"
            $bytes = [Text.Encoding]::ASCII.GetBytes($head)
            $stream.Write($bytes, 0, $bytes.Length)
            if ($method -ne 'HEAD') { $body.CopyTo($stream) }
        }
        catch {
            # The browser dropped the connection, or never used one it opened early.
        }
        finally {
            if ($body) { $body.Dispose() }
            if ($client) { $client.Close() }
        }
    }
}

function Test-SameGame([int]$port, [string]$id) {
    try {
        $request = [Net.WebRequest]::Create("http://127.0.0.1:$port$idPath")
        $request.Proxy = $null
        $request.Timeout = 3000
        $request.ReadWriteTimeout = 3000
        $response = $request.GetResponse()
        try {
            $reader = New-Object IO.StreamReader($response.GetResponseStream())
            return $reader.ReadToEnd() -ceq $id
        }
        finally { $response.Close() }
    }
    catch { return $false }
}

function Open-Game([string]$url) {
    if ($NoBrowser) { return }
    try { Start-Process $url }
    catch {
        Write-Host '  Your browser did not open by itself. Open Edge or Chrome and type the'
        Write-Host '  address shown above.'
        Write-Host ''
    }
}

# Everything below up to Repair-Game is for downloads split into several zips. "Extract All" puts each zip in a
# folder of its own, so files from the other parts are copied in from wherever Windows normally leaves them.

function Get-MissingFile($files, [string]$folder) {
    foreach ($file in $files) {
        $info = New-Object IO.FileInfo((Join-Path $folder $file.Path))
        if (-not $info.Exists -or $info.Length -ne $file.Size) { $file }
    }
}

# Copies what it can from one zip or folder. Only exact copies are kept, so another version is never mixed in.
function Import-Part([string]$source, $wanted, [string]$folder) {
    $zip = $null
    try {
        $entries = @{}
        $roots = @()
        if ([IO.File]::Exists($source)) {
            $zip = [IO.Compression.ZipFile]::OpenRead($source)
            foreach ($entry in $zip.Entries) { $entries[$entry.FullName.Replace('\', '/')] = $entry }
        }
        else { $roots = @($source, "$source\gta7-next", "$source\$(Split-Path $source -Leaf)\gta7-next") }

        foreach ($file in $wanted) {
            $from = $null
            if ($zip) {
                $entry = $entries["gta7-next/$($file.Path)"]
                if ($entry) { $from = $entry.Open() }
            }
            else {
                $found = $roots | ForEach-Object { Join-Path $_ $file.Path } | Where-Object { [IO.File]::Exists($_) } | Select-Object -First 1
                if ($found) { $from = [IO.File]::OpenRead($found) }
            }
            if (-not $from) { continue }

            $target = Join-Path $folder $file.Path
            $temporary = "$target.$PID.tmp"
            try {
                [void][IO.Directory]::CreateDirectory((Split-Path $target -Parent))
                $to = [IO.File]::Create($temporary)
                try { $from.CopyTo($to) } finally { $to.Dispose() }
                if ((Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash -eq $file.Hash) {
                    [IO.File]::Delete($target)
                    [IO.File]::Move($temporary, $target)
                }
            }
            finally {
                $from.Dispose()
                [IO.File]::Delete($temporary)
            }
        }
    }
    catch {
        # An unfinished download or a full disk. Whatever is still missing is reported afterwards.
        $script:importProblem = $_.Exception.GetBaseException().Message
    }
    finally { if ($zip) { $zip.Dispose() } }
}

function Repair-Game([string]$folder) {
    $listPath = Join-Path $folder 'game-files.txt'
    if (-not [IO.File]::Exists($listPath)) { return }
    $lines = [IO.File]::ReadAllLines($listPath)
    $null, $pack, $count = $lines[0].Split("`t")
    $count = [int]$count
    $files = foreach ($line in $lines | Select-Object -Skip 1) {
        $part, $size, $hash, $path = $line.Split("`t")
        [pscustomobject]@{ Part = [int]$part; Size = [long]$size; Hash = $hash; Path = $path }
    }

    $missing = @(Get-MissingFile $files $folder)
    if (-not $missing) { return }
    if ($count -eq 1) {
        throw "Some game files are missing ($($missing.Count) of $($files.Count)).`n`n  Delete this folder, right-click the game zip, choose `"Extract All...`",`n  then `"Extract`", and start the game from the new folder."
    }

    Write-Host ''
    Write-Host '  Putting the parts of the game together. This can take a minute...'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $parent = Split-Path $folder -Parent
    $places = @($folder, $parent)
    if ($parent) { $places += Split-Path $parent -Parent }
    $places += Join-Path $env:USERPROFILE 'Downloads'
    $places = @($places | Where-Object { $_ -and [IO.Directory]::Exists($_) } | Select-Object -Unique)
    $nearby = @($places | ForEach-Object { Get-ChildItem -LiteralPath $_ -ErrorAction SilentlyContinue })

    $problems = @()
    foreach ($part in 1..$count) {
        $wanted = @($missing | Where-Object { $_.Part -eq $part })
        if (-not $wanted) { continue }
        $script:importProblem = $null
        $name = "$pack-${part}of$count"
        # Browsers add " (1)" to a second download of the same file.
        $pattern = '^' + [regex]::Escape($name) + '( ?\(\d+\))?(\.zip)?$'
        $sources = @($nearby | Where-Object { $_.Name -match $pattern }) +
            @($nearby | Where-Object { $_.PSIsContainer -and $_.Name -eq 'gta7-next' -and $_.FullName -ne $folder })
        foreach ($source in $sources) {
            Import-Part $source.FullName $wanted $folder
            $wanted = @(Get-MissingFile $wanted $folder)
            if (-not $wanted) { break }
        }
        if (-not $wanted) { continue }
        if (@($nearby | Where-Object { $_.Name -match $pattern })) {
            $problems += "Part $part of $count is incomplete or damaged. Delete $name.zip,`n  download it again, and put it in the folder shown below."
            if ($script:importProblem) { $problems[-1] += "`n  (Windows said: $($script:importProblem))" }
        }
        else { $problems += "Part $part of $count is missing. Download $name.zip`n  and put it in the folder shown below." }
    }
    if ($problems) {
        # The folder that holds the part 1 zip, or failing that the one around the extracted folder.
        $home1 = $nearby | Where-Object { -not $_.PSIsContainer -and $_.Name -like "$pack-1of$count*.zip" } | Select-Object -First 1
        $put = if ($home1) { $home1.DirectoryName } elseif ((Split-Path $parent -Leaf) -like "$pack-1of$count*") { Split-Path $parent -Parent } else { $parent }
        throw (($problems -join "`n`n  ") + "`n`n  Folder: $put`n`n  You do not need to extract it. Then start the game again from here.")
    }
    Write-Host '  Done.'
}

try {
    $root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'dist'))
    Repair-Game $PSScriptRoot
    $index = Join-Path $root 'index.html'
    if (-not [IO.File]::Exists($index)) { throw 'The "dist" folder with the game files is missing.' }

    $name = 'The game'
    if ([IO.File]::ReadAllText($index) -match '<title>\s*([^<]+?)\s*</title>') { $name = [Net.WebUtility]::HtmlDecode($Matches[1]) }
    $id = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))

    $listener = $null
    $runningPort = 0
    foreach ($port in $ports) {
        $candidate = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, $port)
        try {
            $candidate.Start(200)
            $listener = $candidate
            break
        }
        catch {
            if ($port -and (Test-SameGame $port $id)) { $runningPort = $port; break }
        }
    }

    if ($runningPort) {
        $Host.UI.RawUI.WindowTitle = "$name - already running"
        $url = "http://127.0.0.1:$runningPort/gta7/"
        Write-Host ''
        Write-Host "  $name is already running in another window, so it was opened again"
        Write-Host '  in your browser. Keep that other window open while you play.'
        Write-Host ''
        Write-Host "  Address: $url"
        Write-Host ''
        Write-Host '  This window closes by itself in a few seconds.'
        Open-Game $url
        Start-Sleep -Seconds 8
        exit 0
    }
    if (-not $listener) { throw 'No free network port was found. Restart the computer and try again.' }

    # Workers never print, so clicking in this window (which pauses its output) cannot freeze the game.
    $pool = foreach ($n in 1..24) {
        $shell = [PowerShell]::Create()
        [void]$shell.AddScript($worker.ToString()).AddArgument($listener).AddArgument($root).AddArgument($idPath).AddArgument($id)
        [void]$shell.BeginInvoke()
        $shell
    }

    $url = "http://127.0.0.1:$($listener.LocalEndpoint.Port)/gta7/"
    $Host.UI.RawUI.WindowTitle = "$name - keep this window open while you play"
    Write-Host ''
    Write-Host "  $name is running and opens in your browser now."
    Write-Host ''
    Write-Host '  KEEP THIS WINDOW OPEN WHILE YOU PLAY.'
    Write-Host '  To stop the game, close the browser tab and then this window.'
    Write-Host ''
    Write-Host "  If no browser opens, open Edge or Chrome and go to: $url"
    Write-Host ''
    Open-Game $url
    while ($true) { Start-Sleep -Seconds 1 }
}
catch {
    Write-Host ''
    Write-Host "  $($_.Exception.Message)" -ForegroundColor Yellow
    exit 1
}
