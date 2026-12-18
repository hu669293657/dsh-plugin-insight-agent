# 辅助脚本：在 Windows 上以 Electron 自带的 Node 运行 DSH CLI（bin.js），用于创建测试 Profile、安装插件与 headless 测试。
# 用法示例：
#   Invoke-Expression (Get-Content .\tools\run-dsh.ps1 -Raw -Encoding UTF8)
#   Invoke-Dsh -Arguments @('--profile','insight-test','--from-default-profile','headless','-h')
#   Invoke-Dsh -Arguments @('plugin','--profile','insight-test','add','D:\dsh-plugin-insight-agent')
#   Invoke-Dsh -Arguments @('--profile','insight-test','--patch','test\fixtures\test-model.patch.yml','--json','-') -StdinFile task.txt -EnvVars @{ DSH_INSIGHT_DATA_DIR='D:\dsh-insight-data-test'; DSH_PERMISSION_MODE='danger-full-access' }
# 开发辅助：以 Electron 自带的 Node 运行 DSH CLI（bin.js）。
# 用法：. D:\harness\.tmp\dsh.ps1 ; Invoke-Dsh -Arguments @('--profile','insight-test','-h')
function Invoke-Dsh {
  param(
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [string]$WorkDir = 'D:\harness\.tmp',
    [string]$Tag = 'dsh',
    [string]$StdinFile,
    [hashtable]$EnvVars = @{},
    [int]$TimeoutSec = 900
  )
  $exe = $env:DSH_NODE_EXECUTABLE
  $bin = 'C:\Users\a\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js'
  $out = "D:\harness\.tmp\$Tag-out.txt"
  $err = "D:\harness\.tmp\$Tag-err.txt"
  $quoted = (@($bin) + $Arguments) | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }
  $env:ELECTRON_RUN_AS_NODE = '1'
  $params = @{
    FilePath = $exe
    ArgumentList = $quoted
    WorkingDirectory = $WorkDir
    NoNewWindow = $true
    Wait = $true
    PassThru = $true
    RedirectStandardOutput = $out
    RedirectStandardError = $err
  }
  if ($StdinFile) { $params['RedirectStandardInput'] = $StdinFile }
  foreach ($k in $EnvVars.Keys) { Set-Item -Path "env:$k" -Value $EnvVars[$k] }
  $p = Start-Process @params
  foreach ($k in $EnvVars.Keys) { Remove-Item -Path "env:$k" -ErrorAction SilentlyContinue }
  $stdout = if (Test-Path $out) { Get-Content $out -Raw -Encoding UTF8 } else { '' }
  $stderr = if (Test-Path $err) { Get-Content $err -Raw -Encoding UTF8 } else { '' }
  return [pscustomobject]@{ ExitCode = $p.ExitCode; StdOut = $stdout; StdErr = $stderr; OutFile = $out; ErrFile = $err }
}

