import type { DefaultKnowledge } from "./types";

export const SIDEBAR_FOLDERS: DefaultKnowledge = {
  slug: "sidebar-folders",
  title: "Pastas do workspace na barra lateral",
  description:
    "Como organizar agentes e canais em pastas, seções e subpastas na barra lateral. Donos e administradores usam + → Nova pasta do workspace e o menu da pasta → Nova subpasta.",
  hint: "sidebar-folders (workspace folders)",
  matches(text) {
    return (
      /\b(?:(?:sub)?pastas?|se[cç][aã]o|se[cç][oõ]es|(?:sub)?folders?|sections?|qgs?)\b/i.test(text) &&
      /\b(?:barra lateral|sidebar|workspace|agent(?:e)?s?|canais|canal|channels?|conversas?|qgs?)\b/i.test(text)
    );
  },
  body: `Na web, as pastas do workspace (QGs) funcionam como seções compartilhadas para organizar agentes e canais.
Em Todas, sem busca nem filtro, clique no + da barra lateral, escolha “Nova pasta do workspace”, digite o nome e clique em “Criar”.
Para criar dentro dela, abra o menu (…) da pasta, escolha “Nova subpasta”, dê um nome e clique em “Criar”. São até três níveis contando a primeira pasta. Clique no nome da pasta para abrir ou fechar.
Uma pasta nova começa vazia. Arraste um agente ou canal para ela ou use “Mover para pasta” no menu da conversa. “Fora das pastas” deixa a conversa solta.
Só donos e administradores podem alterar essa organização. Se a opção não aparecer, peça ajuda a um administrador. Cada pessoa continua vendo apenas as conversas a que já tem acesso.
“Nova categoria” organiza conversas só para a própria pessoa. Pastas de arquivos do Drive são outro recurso. Oriente a pessoa na interface, sem afirmar que você fez a alteração.

Respeite as instruções personalizadas e # Approvals. Essa orientação dispensa login (browser_ask_person), segredos (request_secret) e arquivos (create_artifact).`,
};
