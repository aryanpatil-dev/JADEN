# JADEN chat storage helper: saves conversations as JSON files on the USB drive.
# Listens on 127.0.0.1 only, accepts requests only from the JADEN page, and exits when llama-server exits.
param(
  [Parameter(Mandatory = $true)][string]$Dir,
  [Parameter(Mandatory = $true)][int]$Port,
  [Parameter(Mandatory = $true)][int]$AppPort,
  [Parameter(Mandatory = $true)][int]$WatchPid
)

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$hostRx = '^127\.0\.0\.1:' + $Port + '$'
$originRx = '^http://(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]):' + $AppPort + '$'
$maxBody = 64MB

if (-not (Test-Path -LiteralPath $Dir)) { New-Item -ItemType Directory -Path $Dir -Force | Out-Null }

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
$listener.Start()

function Send-Reply($ctx, [int]$code, [string]$body) {
  $res = $ctx.Response
  $res.StatusCode = $code
  $res.ContentType = 'application/json; charset=utf-8'
  $bytes = $utf8.GetBytes($body)
  $res.ContentLength64 = $bytes.Length
  if ($bytes.Length -gt 0) { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
  $res.OutputStream.Close()
}

function Handle-Request($ctx) {
  $req = $ctx.Request
  $res = $ctx.Response

  # Block DNS-rebinding and other websites from talking to this helper
  if ($req.Headers['Host'] -notmatch $hostRx) { Send-Reply $ctx 403 '{"error":"bad host"}'; return }
  $origin = $req.Headers['Origin']
  if ($origin) {
    if ($origin -notmatch $originRx) { Send-Reply $ctx 403 '{"error":"bad origin"}'; return }
    $res.AddHeader('Access-Control-Allow-Origin', $origin)
    $res.AddHeader('Vary', 'Origin')
    $res.AddHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS')
    $res.AddHeader('Access-Control-Allow-Headers', 'Content-Type')
  }

  $method = $req.HttpMethod
  if ($method -eq 'OPTIONS') { Send-Reply $ctx 204 ''; return }
  $path = $req.Url.AbsolutePath

  if ($method -eq 'GET' -and $path -eq '/api/ping') { Send-Reply $ctx 200 '{"ok":true}'; return }

  if ($method -eq 'GET' -and $path -eq '/api/chats') {
    $parts = New-Object System.Collections.Generic.List[string]
    foreach ($f in Get-ChildItem -LiteralPath $Dir -Filter '*.json' -File) {
      $txt = [System.IO.File]::ReadAllText($f.FullName, $utf8)
      if ($txt.TrimStart().StartsWith('{')) { $parts.Add($txt) }
    }
    Send-Reply $ctx 200 ('[' + ($parts -join ',') + ']')
    return
  }

  if ($path -match '^/api/chats/([A-Za-z0-9_-]{1,64})$') {
    $id = $Matches[1]
    $file = Join-Path $Dir ($id + '.json')

    if ($method -eq 'PUT') {
      if ($req.ContentLength64 -gt $maxBody) { Send-Reply $ctx 413 '{"error":"too large"}'; return }
      $reader = New-Object System.IO.StreamReader($req.InputStream, $utf8)
      $body = $reader.ReadToEnd()
      if (-not $body.TrimStart().StartsWith('{')) { Send-Reply $ctx 400 '{"error":"bad body"}'; return }
      $tmp = Join-Path $Dir ($id + '.part')
      [System.IO.File]::WriteAllText($tmp, $body, $utf8)       # write to a temp file first so a pulled USB can't corrupt a chat
      Move-Item -LiteralPath $tmp -Destination $file -Force
      Send-Reply $ctx 200 '{"ok":true}'
      return
    }

    if ($method -eq 'DELETE') {
      if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
      Send-Reply $ctx 200 '{"ok":true}'
      return
    }
  }

  Send-Reply $ctx 404 '{"error":"not found"}'
}

try {
  $task = $listener.GetContextAsync()
  while ($true) {
    if (-not (Get-Process -Id $WatchPid -ErrorAction SilentlyContinue)) { break }   # llama-server gone -> shut down
    if ($task.Wait(1000)) {
      $ctx = $task.Result
      $task = $listener.GetContextAsync()
      try { Handle-Request $ctx } catch {
        try { Send-Reply $ctx 500 '{"error":"server error"}' } catch {}
      }
    }
  }
} finally {
  $listener.Stop()
}
