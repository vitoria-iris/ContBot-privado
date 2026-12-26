# Roteiro: o que o ContoBot enxerga num PC com Windows

Serve para decidir, antes de construir o controle de tela no Windows, se o agente consegue achar botões e campos no Domínio.
É só de leitura: não clica, não digita e não muda nada no Domínio. A primeira parte leva uns 10 minutos.

Sobre a internet: se o aplicativo do ContoBot não estiver neste PC, ele pergunta e baixa uma ferramenta, o leitor de tela
`agent-desktop` 1.3.1, do endereço oficial. Confere se o arquivo é igual ao publicado, usa e apaga no fim. **Nada deste PC é enviado.**

## Antes de começar

1. Use um PC com Windows 10 ou 11. Não precisa ter o aplicativo do ContoBot; se tiver, deixe-o aberto e nada é baixado.
2. Entre você no Domínio, numa **empresa de teste**. Nenhum campo de senha pode estar na tela.
3. Feche ou minimize e-mail, WhatsApp, planilhas e qualquer janela com dados de cliente.
4. Baixe [`verificar-tela.ps1`](../scripts/windows/verificar-tela.ps1) (botão "Download raw file" no GitHub) para a pasta Downloads.

## Rodar

1. Abra o menu Iniciar, digite `PowerShell` e abra. **Não** use "Executar como administrador".
2. Cole e aperte Enter:

   ```powershell
   powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\verificar-tela.ps1"
   ```

   O `Bypass` vale só para esta execução e só deixa este arquivo rodar. Não muda a configuração do PC nem o antivírus.

3. Se ele perguntar se pode baixar o leitor de tela, responda `s`. Depois escolha o número da janela do Domínio e diga o que ela é.
4. Quando ele pedir, clique na janela do Domínio e deixe o mouse parado sobre um botão, sem clicar nele.
5. Ele mostra a tela capturada e depois um recorte com uma cruz vermelha. Feche cada um e responda `s` ou `n`.
6. Copie só o trecho entre `===== RESULTADO` e a última linha.

Se o Windows, o antivírus ou a empresa bloquear alguma coisa, ele para e explica. Pare também e envie a mensagem que apareceu.
**Não desligue nenhuma proteção** e não crie exceção no antivírus.

## Parte 1: rode só isto agora

Com a escala do Windows em 100% (Configurações › Sistema › Tela). Se precisar mudar a escala, feche e abra o Domínio depois.

| Rodada | Programa | Tela aberta nele | Escala |
| --- | --- | --- | --- |
| 2 | Domínio instalado | a de importação de lançamentos, sem importar | 100% |
| 6 | Domínio Web | a de importação de lançamentos, sem importar | 100% |

Se só tiver um dos dois, faça só a rodada dele. Envie o resultado e pare aqui. No fim, volte à escala que estava.

## Parte 2: fica para depois

Só rode quando for pedido, depois de vermos a parte 1. A cada mudança de escala, feche e abra o Domínio.

| Rodada | Programa | Tela aberta nele | Escala |
| --- | --- | --- | --- |
| 1 | Domínio instalado | a principal | 100% |
| 3 | Domínio instalado | a principal | 125% |
| 4 | Domínio instalado | a principal | 150% |
| 5 | Domínio Web | a principal | 100% |
| 7 | Domínio Web | a principal | 125% |
| 8 | Domínio Web | a principal | 150% |

Com dois monitores, repita a rodada 1 ou 5 com o programa no segundo.

## O que enviar, e o que não

Envie o trecho copiado de cada rodada, com o número dela. Ele só tem quantidades, tipos de controle, tamanho da tela,
palavras comuns de uma lista fixa (como "gravar" e "importar") e as suas respostas.

**Não envie** foto ou print da tela, nem a lista de janelas que aparece no começo: ela mostra os títulos, que podem ter
nome de cliente. Se quiser mandar um print mesmo assim, cubra antes nome da empresa, CNPJ, CPF, valores, usuário e endereço do servidor.

A imagem capturada e a ferramenta baixada ficam numa pasta temporária do PC, apagada no fim. Se ela não puder ser apagada, o programa mostra o caminho para você apagar.

## Como ler o resultado

| Linha | Bom sinal | Sinal de que será por imagem |
| --- | --- | --- |
| `de acao com nome` | dezenas, com `gravar`, `importar` ou `utilitarios` nas palavras conhecidas | zero, ou só minimizar, maximizar e fechar |
| `Programa legivel na imagem` | `sim` | `NAO`, com a imagem quase toda preta: nem por imagem funciona |
| `Coordenada certa` | `sim` em cada escala | `NAO` em alguma: o clique cairia no lugar errado nela |
| `Aberto como administrador` | `nao` | `SIM`: o Windows impede o agente de mexer nele |
