# Relatório de implementação - Sticker Mural

Data: 26/11/2026
Base de trabalho: `StickerMural_codigo_para_ver.zip` (cópia de trabalho)

## Correções implementadas

1. **Segredos e ambiente**
   - `.gitignore` agora ignora `.env`, `.env.*`, bancos SQLite e variantes, mantendo `.env.example` versionável.
   - `.env.example` documenta `APP_ORIGIN` e remove `ADMIN_REVIEW_TOKEN`.
   - A inicialização valida `PORT`; em produção exige `NODE_ENV=production`, `APP_ENV=production`, `APP_ORIGIN` HTTPS e `MODERATION_API_URL` HTTPS quando configurada.
   - Não foi criado `SESSION_SECRET`, pois a arquitetura existente usa tokens aleatórios por sessão e guarda somente SHA-256 no SQLite.

2. **Autorização administrativa RBAC**
   - Migração aditiva adiciona `users.role` com `USER` como padrão e restrição `USER | ADMIN`.
   - A consulta de sessão carrega `role` somente para uso interno do backend.
   - `requireAdminUser` valida sessão e papel antes da revisão manual.
   - Removida a autorização baseada em `ADMIN_REVIEW_TOKEN`/`x-admin-token`.
   - Criado `scripts/promote-admin.ts` e comando `bun run promote-admin`; o script promove uma conta existente pelo `ADMIN_EMAIL`, sem endpoint público.
   - Campos de perfil não permitem alterar `role`.

3. **Privacidade**
   - `GET /user` e `listUsersForDevelopment` não retornam e-mail.
   - Perfil público não retorna e-mail; o próprio titular continua podendo consultar o seu.
   - `/auth/me` e perfil próprio usam serialização explícita sem `role`.
   - Painel `public/teste.js` não exibe nem pesquisa por e-mail.

4. **Sessões e senha**
   - Mantidos `Bun.password.hash`, `Bun.password.verify`, token aleatório de 32 bytes, hash SHA-256 no banco e cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção.
   - Alterar senha via `PUT` ou `PATCH` revoga todas as sessões do usuário e limpa o cookie da resposta, exigindo novo login.

5. **CSRF e rate limiting**
   - Todas as operações `POST`, `PUT`, `PATCH` e `DELETE` exigem `Origin` exato e confiável.
   - IP é obtido por `server.requestIP(req)`; `X-Forwarded-For` não é aceito como fonte de identidade.
   - Limites: login 5/15 min por IP; cadastro 5/h por IP; sticker 20/h por IP/usuário; revisão ADMIN 10/10 min por IP/ADMIN.
   - Excesso retorna `429` com `Retry-After`; entradas expiradas são removidas e o mapa possui limite defensivo.

6. **Painel de desenvolvimento e moderação**
   - `/teste.html`, `/teste.css` e `/teste.js` não são servidos em produção.
   - `MODERATION_API_KEY` permanece apenas no backend.
   - Erros de rede do provedor não são persistidos com mensagens brutas que poderiam revelar detalhes da URL; a falha mantém o sticker sem aprovação automática.
   - A resposta bruta do provedor não é armazenada integralmente; apenas decisão e justificativa são guardadas.

7. **Testes e documentação**
   - Atualizados testes de privacidade, role, autorização ADMIN, tentativa com header legado, CSRF, rate limit, cookie seguro, revogação de sessões e painel em produção.
   - `tests/schema-check.cjs` agora verifica a migração `role`, padrão USER, promoção ADMIN e rejeição de papel inválido.
   - Atualizados `README.md`, `CHANGELOG_ENTREGA.md`, `package.json` e `tsconfig.json`.

## Validação realizada neste ambiente

- TypeScript transpile/sintaxe: 7 arquivos, 0 diagnósticos.
- Typecheck estático auxiliar com declarações temporárias para Bun/Node: aprovado. **Não substitui** `bun run typecheck` com os tipos oficiais do Bun.
- `node tests/schema-check.cjs`: aprovado; migração simulada preservou os dados legados e aplicou `USER` por padrão.
- `node --check public/app.js`: aprovado.
- `node --check public/teste.js`: aprovado.
- `node --check tests/schema-check.cjs`: aprovado.
- Regras `.gitignore`: `.env`, `.env.local` e `.env.production` ignorados; `.env.example` permitido.

## Validações ainda pendentes

O executável Bun não está instalado neste ambiente. Portanto, não foi possível executar:

```bash
bun install
bun run typecheck
bun test
```

Também não foi possível iniciar o servidor para testes manuais reais. Antes de considerar a entrega pronta para produção, execute os comandos acima em um ambiente com Bun, revise os resultados e faça backup do SQLite com o servidor parado antes da primeira inicialização que aplique a migração.

## GitHub e preservação

O repositório remoto `LucasHingst/Projeto_Progr_Software` foi consultado. As branches disponíveis (`main`, `feature/sticker-mural-html`, `fix/backend-crud-security` e `LucasHingst-patch-1`) ainda apresentam um README de uma versão CRUD antiga, sem a arquitetura de murais, sessões e moderação presente no ZIP fornecido. Para não aplicar correções em uma base diferente e potencialmente destruir trabalho, as alterações foram feitas somente na cópia local do ZIP que corresponde à aplicação auditada.

Nenhum commit, push, pull request ou deploy foi realizado. O ZIP original e os backups não foram alterados.
