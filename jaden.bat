@echo off
setlocal EnableExtensions
chcp 65001 >nul
title JADEN // Portable Offline AI Core

for /f "delims=" %%E in ('echo prompt $E^| cmd') do set "ESC=%%E"

:: Claude Code Terracotta Coral (#D97757)
set "C_BANNER=%ESC%[38;2;217;119;87m"
set "C_DIM=%ESC%[38;2;148;163;184m"
set "C_OK=%ESC%[38;2;16;185;129m"
set "C_WARN=%ESC%[38;2;245;158;11m"
set "C_ERR=%ESC%[38;2;239;68;68m"
set "C_BOLD=%ESC%[1m"
set "C_RST=%ESC%[0m"

set "ROOT=%~dp0"
set "CONFIG_FILE=%ROOT%config\settings.json"
set "SERVER_EXE=%ROOT%runtime\llama-server.exe"
set "INTERFACE_DIR=%ROOT%interface"
set "LOG_FILE=%ROOT%data\jaden_server.log"
set "ERR_FILE=%ROOT%data\jaden_err.log"

if not exist "%SERVER_EXE%" (
    echo %C_ERR%  [ERROR] Missing runtime binary: %SERVER_EXE%%C_RST%
    pause
    exit /b 1
)

if not exist "%CONFIG_FILE%" (
    echo %C_ERR%  [ERROR] Missing configuration file: %CONFIG_FILE%%C_RST%
    pause
    exit /b 1
)

for /f "usebackq tokens=1,* delims==" %%A in (`powershell -NoProfile -Command "$c = Get-Content -Raw '%CONFIG_FILE%' | ConvertFrom-Json; Write-Output ('MODEL_FILE=' + $c.model_file); Write-Output ('HOST=' + $c.host); Write-Output ('PORT=' + $c.port); Write-Output ('THREADS=' + $c.threads); Write-Output ('CTX=' + $c.context_size); Write-Output ('NGL=' + $c.gpu_layers)"`) do (
    set "%%A=%%B"
)

set "MODEL_PATH=%ROOT%models\%MODEL_FILE%"

if not exist "%MODEL_PATH%" (
    echo %C_ERR%  [ERROR] GGUF model not found: %MODEL_PATH%%C_RST%
    pause
    exit /b 1
)

if not exist "%ROOT%data\conversations" mkdir "%ROOT%data\conversations"

:: Kill any leftover server holding the port
taskkill /IM llama-server.exe /F >nul 2>&1

call :DRAW_BANNER
echo   %C_DIM%Model   :%C_RST% %C_BOLD%%MODEL_FILE%%C_RST%
echo   %C_DIM%Compute :%C_RST% %THREADS% CPU Threads ^| Context %CTX% ^| %HOST%:%PORT%
echo.

powershell -NoProfile -Command ^
  "$argsList = @('-m', '%MODEL_PATH%', '--host', '%HOST%', '--port', '%PORT%', '-t', '%THREADS%', '-c', '%CTX%', '-ngl', '%NGL%');" ^
  "$h = (& '%SERVER_EXE%' --help 2>&1 | Out-String); if ($h -match '--load-mode') { $argsList += @('-lm','none') } elseif ($h -match '--no-mmap') { $argsList += '--no-mmap' }; if ($h -match '--parallel') { $argsList += @('-np','1') };" ^
  "if (Test-Path '%INTERFACE_DIR%\index.html') { $argsList += @('--path', '%INTERFACE_DIR%') };" ^
  "$proc = Start-Process -FilePath '%SERVER_EXE%' -ArgumentList $argsList -WindowStyle Hidden -PassThru -RedirectStandardOutput '%LOG_FILE%' -RedirectStandardError '%ERR_FILE%';" ^
  "$store = '%ROOT%runtime\jaden-store.ps1'; if (Test-Path -LiteralPath $store) { Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$store,'-Dir','%ROOT%data\conversations','-Port',[string]([int]'%PORT%'+1),'-AppPort','%PORT%','-WatchPid',[string]$proc.Id) };" ^
  "$url = 'http://%HOST%:%PORT%/health';" ^
  "$e=[string][char]27; $w=28; $g=@(@(169,78,57),@(188,94,71),@(207,109,83),@(217,119,87),@(225,132,102),@(233,149,121),@(240,169,143),@(246,189,169));" ^
  "function Bar($p,$t) { $f=[int]($p*$w); $sw=$t %% ($w+6); $o=''; for ($k=0; $k -lt $w; $k++) { if ($k -lt $f) { $c=$g[[int][math]::Floor($k*7/($w-1))]; if ([math]::Abs($k-$sw) -le 1) { $c=$g[7] }; $o+=$e+'[38;2;'+$c[0]+';'+$c[1]+';'+$c[2]+'m'+[char]0x2588 } else { $o+=$e+'[38;2;70;75;90m'+[char]0x2591 } }; return $o+$e+'[0m' };" ^
  "for ($t=0; $t -le 6000; $t++) { if ($proc.HasExited) { Write-Host ''; exit 2 }; $p=0.97*(1-[math]::Exp(-$t/150)); Write-Host -NoNewline ([string][char]13 + '  [BOOT]  Loading weights ' + (Bar $p $t) + ' ' + [int]($p*100) + [char]37 + '  ' + [math]::Floor($t/10) + 's '); if ($t %% 10 -eq 0) { try { $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { Write-Host -NoNewline ([string][char]13 + '  [BOOT]  Loading weights ' + (Bar 1 0) + ' 100' + [char]37 + '  ' + [math]::Floor($t/10) + 's '); Write-Host ''; exit 0 } } catch {} }; Start-Sleep -Milliseconds 100 };" ^
  "Write-Host ''; exit 1"

if errorlevel 1 (
    echo %C_ERR%  [ERROR] JADEN engine failed to initialize or timed out.%C_RST%
    echo %C_DIM%  --- Last lines of %ERR_FILE% ---%C_RST%
    if exist "%ERR_FILE%" powershell -NoProfile -Command "Get-Content '%ERR_FILE%' -Tail 15"
    echo.
    taskkill /IM llama-server.exe /F >nul 2>&1
    pause
    exit /b 1
)

call :DRAW_BANNER
echo   %C_DIM%Model   :%C_RST% %C_BOLD%%MODEL_FILE%%C_RST%
echo   %C_DIM%Compute :%C_RST% %THREADS% CPU Threads ^| Context %CTX% ^| %HOST%:%PORT%
echo   %C_OK%[ONLINE] Neural core active at http://%HOST%:%PORT%%C_RST%
echo   %C_DIM%Chats   :%C_RST% %ROOT%data\conversations

start "" "http://%HOST%:%PORT%"

echo.
echo %C_DIM%  ──────────────────────────────────────────────────────%C_RST%
echo   %C_BOLD%Press ANY KEY here to shut down JADEN safely before%C_RST%
echo   %C_BOLD%ejecting your USB drive.%C_RST%
echo %C_DIM%  ──────────────────────────────────────────────────────%C_RST%
pause >nul

echo.
echo   %C_WARN%[SHUTDOWN] Terminating inference engine...%C_RST%
taskkill /IM llama-server.exe /F >nul 2>&1
echo   %C_OK%[OFFLINE]  Safe to eject USB drive.%C_RST%
timeout /t 2 >nul
exit /b 0

:DRAW_BANNER
cls
echo.
echo %C_BANNER%     ██╗ █████╗ ██████╗ ███████╗███╗   ██╗%C_RST%
echo %C_BANNER%     ██║██╔══██╗██╔══██╗██╔════╝████╗  ██║%C_RST%
echo %C_BANNER%     ██║███████║██║  ██║█████╗  ██╔██╗ ██║%C_RST%
echo %C_BANNER%██   ██║██╔══██║██║  ██║██╔══╝  ██║╚██╗██║%C_RST%
echo %C_BANNER%╚█████╔╝██║  ██║██████╔╝███████╗██║ ╚████║%C_RST%
echo %C_BANNER% ╚════╝ ╚═╝  ╚═╝╚═════╝ ╚══════╝╚═╝  ╚═══╝%C_RST%
echo %C_DIM%  Portable Offline Neural Core  ^|  Drive: %C_BOLD%%ROOT%%C_RST%
echo %C_DIM%  ──────────────────────────────────────────────────────%C_RST%
echo.
exit /b 0