# ContoBot no Mac: por que o Mac pede a senha depois de atualizar, e como parar

O Chromium (dentro do app) guarda a chave que protege o login do app (os cookies) no Keychain de login, no item
**"ContBot Safe Storage"**. O Keychain deixa o app ler esse item pela **assinatura do app**: quando a pessoa escolhe
"Permitir Sempre", o item passa a aceitar o requisito de assinatura (designated requirement) daquele app.

- Assinatura **ad hoc** (`codesign -dr -` mostra `cdhash H"…"`): o requisito é o hash do próprio binário e muda a cada
  build. O app novo é um desconhecido para o item e o Mac pede a **senha de login** de novo a cada atualização.
- Assinatura com **certificado fixo** (`certificate leaf = H"…"`): o requisito é o mesmo em todo build. O Mac pede uma vez
  (na troca de ad hoc para o certificado) e, com "Permitir Sempre", nunca mais.

O app nunca cria o certificado sozinho e a cifra dos cookies continua ligada.

## Passo único no Mac

1. Acesso às Chaves › menu Acesso às Chaves › Assistente de Certificado › Criar um Certificado…
2. Nome **ContBot Local** · Tipo de identidade **Autoassinada** · Tipo de certificado **Assinatura de Código** › Criar.
3. Dois cliques no certificado › Confiar › "Ao usar este certificado": **Sempre Confiar**. Sem isso o macOS ignora o
   certificado para assinar (`security find-identity -v` não o lista).
4. No Terminal: `security find-identity -v -p codesigning` deve listar `"ContBot Local"`.
5. Guarde um backup (.p12) do certificado: um certificado novo é uma assinatura nova e pede a senha mais uma vez.

O botão de atualização pelo app ("Atualizar pela main do GitHub…") só enxerga o certificado chamado `ContBot Local`
(um app aberto pelo Finder não herda variáveis do shell, então `CONTBOT_SIGN_IDENTITY` só vale para
`bun run package:mac:local` rodado no Terminal).

## O que o app e o build dizem agora

- Antes de montar uma atualização, o diálogo diz se o Mac vai pedir a senha (sem certificado válido, "Atualizar assim
  mesmo"; certificado novo para o Keychain: "uma vez").
- Depois de montar, o app lê de volta a assinatura do build; se saiu ad hoc sem aviso, pergunta antes de trocar o app
  ("Manter a versão atual" / "Instalar mesmo assim").
- Na primeira abertura depois da atualização (inclusive a diária, sem janela) o aviso aparece junto de "ContoBot atualizado".
- `bun run package:mac:local` imprime um aviso grande quando fica ad hoc, falha se `CONTBOT_SIGN_IDENTITY` não é uma
  identidade válida e aceita `--require-signature` para falhar em vez de avisar.

## Como conferir no Mac

```sh
security find-identity -v -p codesigning            # lista "ContBot Local"
codesign -dr - /Applications/ContBot.app            # certificate leaf = H"…" (e não cdhash)
codesign -dv --verbose=2 /Applications/ContBot.app  # Authority=ContBot Local (e não Signature=adhoc)
```

Teste: build A instala e pede a senha no máximo uma vez ("Permitir Sempre"); o build B, vindo da atualização pelo app,
instala por cima e abre sem pedir; o `codesign -dr -` dos dois mostra o mesmo `certificate leaf`; o login do app continua.
