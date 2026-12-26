# Verificação só de leitura: o que o ContoBot conseguiria enxergar numa janela deste PC.
# Como usar e o que cobrir antes: docs/controle-tela-windows-roteiro.md
#
# Não clica, não digita, não muda configuração e não envia nada pela internet.
# O resultado só tem números, tipos de controle, palavras de uma lista fixa e as suas respostas.
# Título de janela, texto lido e imagens nunca entram nele; a imagem temporária é apagada no fim.
$ErrorActionPreference = 'Stop'

# As únicas palavras que podem aparecer no resultado, sem acento e em minúsculas.
$Conhecidas = 'arquivo', 'editar', 'utilitarios', 'importacao', 'importar', 'exportar', 'relatorios', 'ajuda', 'novo',
  'abrir', 'gravar', 'salvar', 'salvar como', 'excluir', 'cancelar', 'fechar', 'ok', 'sim', 'nao', 'pesquisar',
  'imprimir', 'sair', 'minimizar', 'maximizar', 'restaurar', 'avancar', 'voltar', 'concluir', 'confirmar'
# Controles em que se clica ou se escreve.
$DeAcao = 'button', 'textfield', 'combobox', 'checkbox', 'radiobutton', 'menuitem', 'tab', 'link', 'treeitem', 'cell', 'listitem'

function Get-Simples([string]$texto) {
  $d = $texto.Replace('&', '').Trim().ToLowerInvariant().Normalize([Text.NormalizationForm]::FormD)
  return ([regex]::Replace($d, '\p{Mn}', '')).TrimEnd('.', ':', [char]0x2026)
}

# Percorre a árvore da janela e devolve só contagens e palavras da lista.
function Measure-Arvore($raiz) {
  $r = @{ Total = 0; Acao = 0; ComNome = 0; ComRef = 0; Tipos = @{}; Palavras = @{} }
  $fila = New-Object System.Collections.Stack
  if ($raiz) { $fila.Push($raiz) }
  while ($fila.Count -gt 0) {
    $no = $fila.Pop()
    $r.Total++
    $tipo = [string]$no.role
    $r.Tipos[$tipo] = 1 + [int]$r.Tipos[$tipo]
    if ($no.ref_id) { $r.ComRef++ }
    if ($DeAcao -contains $tipo) {
      $r.Acao++
      if ($no.name) { $r.ComNome++ }
    }
    if ($no.name) {
      $nome = Get-Simples ([string]$no.name)
      if ($Conhecidas -contains $nome) { $r.Palavras[$nome] = $true }
    }
    foreach ($filho in @($no.children)) { if ($filho) { $fila.Push($filho) } }
  }
  return $r
}

# Lê uma grade de pontos: uma captura bloqueada sai toda preta ou de uma cor só.
function Measure-Imagem($bmp) {
  $pretos = 0; $n = 0; $cores = @{}
  for ($y = 0; $y -lt $bmp.Height; $y += [Math]::Max(1, [int]($bmp.Height / 60))) {
    for ($x = 0; $x -lt $bmp.Width; $x += [Math]::Max(1, [int]($bmp.Width / 60))) {
      $c = $bmp.GetPixel($x, $y); $n++
      if (($c.R + $c.G + $c.B) -lt 24) { $pretos++ }
      $cores[$c.ToArgb()] = $true
    }
  }
  return @{ Preto = [int](100 * $pretos / $n); Cores = $cores.Count }
}

function Invoke-Leitor {
  # Só comandos de leitura passam daqui.
  if ('list-windows', 'list-displays', 'snapshot', 'screenshot' -notcontains $args[0]) { throw 'Comando recusado.' }
  $ErrorActionPreference = 'Continue' # no PowerShell 5.1, um aviso do programa viraria erro
  $saida = & $script:Leitor @args 2>$null
  $json = ($saida -join "`n") | ConvertFrom-Json
  if (-not $json.ok) { throw "O leitor recusou $($args[0]): $($json.error.code)" }
  return $json.data
}

function Read-SimNao([string]$pergunta) {
  do { $r = (Read-Host "$pergunta (s/n)").Trim().ToLowerInvariant() } until ($r -eq 's' -or $r -eq 'n')
  if ($r -eq 's') { return 'sim' } else { return 'NAO' }
}

function Show-Imagem($imagem, [string]$titulo) {
  $f = New-Object Windows.Forms.Form
  $f.Text = $titulo; $f.WindowState = 'Maximized'; $f.TopMost = $true
  $p = New-Object Windows.Forms.PictureBox
  $p.Dock = 'Fill'; $p.SizeMode = 'Zoom'; $p.Image = $imagem
  $f.Controls.Add($p)
  [void]$f.ShowDialog()
  $f.Dispose()
}

function Start-Verificacao {
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Tela {
  [StructLayout(LayoutKind.Sequential)] public struct Ponto { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out Ponto p);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool h, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr p, uint a, out IntPtr t);
  [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr t, int c, out int v, int n, out int r);
  public static string Administrador(int pid) {
    IntPtr p = OpenProcess(0x1000, false, pid), t; int v, r;
    if (p == IntPtr.Zero) return "nao deu para saber";
    try {
      if (!OpenProcessToken(p, 8, out t)) return "nao deu para saber";
      try { return !GetTokenInformation(t, 20, out v, 4, out r) ? "nao deu para saber" : v != 0 ? "SIM" : "nao"; }
      finally { CloseHandle(t); }
    } finally { CloseHandle(p); }
  }
}
'@
  # Coordenadas em pixels reais, como as do leitor, em qualquer escala.
  [void][Tela]::SetThreadDpiAwarenessContext([IntPtr](-4))

  $pasta = Join-Path $env:TEMP ('verificar-tela-' + [guid]::NewGuid().ToString('N'))
  [void](New-Item -ItemType Directory $pasta)
  $antes = $env:AGENT_DESKTOP_HOME
  $bmp = $null; $recorte = $null
  try {
    # O leitor é o que já vem no aplicativo do ContoBot. Os primeiros instaladores escreviam "ContBot".
    $app = Get-Process -Name ContoBot, ContBot -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1
    $lugares = @()
    if ($app) { $lugares += Join-Path (Split-Path $app.Path) 'resources\bin\agent-desktop.exe' }
    foreach ($nome in 'ContoBot', 'ContBot') { $lugares += Join-Path $env:LOCALAPPDATA "Programs\$nome\resources\bin\agent-desktop.exe" }
    $script:Leitor = $lugares | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $script:Leitor) { throw 'Não achei o ContoBot neste PC. Abra o aplicativo do ContoBot e rode de novo.' }
    $env:AGENT_DESKTOP_HOME = Join-Path $pasta 'estado'

    $janelas = @(Invoke-Leitor list-windows | ForEach-Object { $_ } | Where-Object { $_.title })
    Write-Host "`nJanelas abertas (esta lista não vai para o resultado):"
    for ($i = 0; $i -lt $janelas.Count; $i++) { Write-Host "  $($i + 1). $($janelas[$i].app_name) - $($janelas[$i].title)" }
    do { $n = (Read-Host 'Número da janela a verificar') -as [int] } until ($n -ge 1 -and $n -le $janelas.Count)
    $janela = $janelas[$n - 1]
    do { $qual = Read-Host 'O que ela é? 1 = Domínio instalado, 2 = Domínio Web, 3 = outro programa' } until ('1', '2', '3' -contains $qual)
    $qualNome = @{ '1' = 'Dominio instalado'; '2' = 'Dominio Web'; '3' = 'outro programa' }[$qual]

    $linhas = New-Object System.Collections.Generic.List[string]
    $linhas.Add("Verificacao de tela - $qualNome")
    $linhas.Add("Windows: $([Environment]::OSVersion.Version)")
    $linhas.Add("Aberto como administrador: $([Tela]::Administrador([int]$janela.pid))")

    Write-Host "`nLendo a janela (pode levar até 30 segundos)..."
    try {
      $foto = Invoke-Leitor snapshot --window-id $janela.id --max-depth 40 --timeout-ms 30000
      $m = Measure-Arvore $foto.tree
      $linhas.Add("Leitura completa: $($foto.complete)")
      $linhas.Add("Itens lidos: $($m.Total); de acao: $($m.Acao); de acao com nome: $($m.ComNome); acionaveis: $($m.ComRef)")
      $linhas.Add('Tipos: ' + (($m.Tipos.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ', '))
      $linhas.Add('Palavras conhecidas: ' + (($m.Palavras.Keys | Sort-Object) -join ', '))
    } catch { $linhas.Add("Leitura da janela falhou: $($_.Exception.Message)") }

    Write-Host "`nAgora a imagem. Aperte Enter e, em 8 segundos, clique você na janela do programa para"
    Write-Host 'trazê-la para a frente e deixe a ponta do mouse parada em cima de um botão.'
    [void](Read-Host 'Enter para começar')
    Start-Sleep -Seconds 8
    $cursor = New-Object Tela+Ponto
    [void][Tela]::GetCursorPos([ref]$cursor)
    $monitores = @(Invoke-Leitor list-displays | ForEach-Object { $_ })
    $indice = 0
    for ($i = 0; $i -lt $monitores.Count; $i++) {
      $b = $monitores[$i].bounds
      if ($cursor.X -ge $b.x -and $cursor.X -lt $b.x + $b.width -and $cursor.Y -ge $b.y -and $cursor.Y -lt $b.y + $b.height) { $indice = $i }
    }
    $monitor = $monitores[$indice]
    $arquivo = Join-Path $pasta 'tela.png'
    [void](Invoke-Leitor screenshot --screen $indice $arquivo)
    $bmp = New-Object Drawing.Bitmap $arquivo
    $im = Measure-Imagem $bmp
    $linhas.Add("Monitores: $($monitores.Count); usado: $($indice + 1); escala: $([int](100 * $monitor.scale))%")
    $linhas.Add("Tamanho do monitor: $($monitor.bounds.width)x$($monitor.bounds.height); da imagem: $($bmp.Width)x$($bmp.Height)")
    $linhas.Add("Imagem: $($im.Preto)% preta; $($im.Cores) cores na amostra")

    Write-Host "`nVou mostrar a imagem capturada. Olhe se dá para ler a janela do programa e feche."
    Show-Imagem $bmp 'Dá para ler o programa? Feche para continuar'
    $linhas.Add("Programa legivel na imagem: $(Read-SimNao 'Deu para ler a janela do programa (não estava preta nem borrada)?')")

    # O mouse não sai na captura: a cruz mostra onde o agente clicaria.
    $x = [int]($cursor.X - $monitor.bounds.x); $y = [int]($cursor.Y - $monitor.bounds.y)
    $recorte = New-Object Drawing.Bitmap 320, 200
    $g = [Drawing.Graphics]::FromImage($recorte)
    $g.DrawImage($bmp, (New-Object Drawing.Rectangle 0, 0, 320, 200), (New-Object Drawing.Rectangle ($x - 160), ($y - 100), 320, 200), [Drawing.GraphicsUnit]::Pixel)
    $caneta = New-Object Drawing.Pen ([Drawing.Color]::Red), 2
    $g.DrawLine($caneta, 145, 100, 175, 100); $g.DrawLine($caneta, 160, 85, 160, 115)
    $caneta.Dispose(); $g.Dispose()
    Show-Imagem $recorte 'A cruz está no botão em que você deixou o mouse? Feche para continuar'
    $linhas.Add("Coordenada certa (cruz no botao): $(Read-SimNao 'A cruz vermelha estava no lugar em que você deixou o mouse?')")

    Write-Host "`n===== RESULTADO: copie daqui até o fim ====="
    $linhas | ForEach-Object { Write-Host $_ }
    Write-Host '============================================'
  } finally {
    if ($recorte) { $recorte.Dispose() }
    if ($bmp) { $bmp.Dispose() }
    $env:AGENT_DESKTOP_HOME = $antes
    Remove-Item -Recurse -Force $pasta -ErrorAction SilentlyContinue
    if (Test-Path $pasta) { Write-Host "Atenção: apague esta pasta, ela pode ter a imagem da tela: $pasta" }
  }
}

# Carregar com ponto (`. verificar-tela.ps1`) só traz as funções, para teste.
if ($MyInvocation.InvocationName -ne '.') { Start-Verificacao }
