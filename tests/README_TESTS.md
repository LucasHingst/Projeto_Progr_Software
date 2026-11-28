# Testes

`api.test.ts` é o smoke test de integração para executar com `bun test`. Ele cria um banco temporário separado, usa porta dinâmica e remove o ambiente temporário ao finalizar, sem tocar no `database.sqlite` de desenvolvimento.

`schema-check.cjs` é uma verificação auxiliar do DDL/migrações SQLite usando o módulo nativo `node:sqlite`. Ela verifica criação das tabelas e execução do esquema; não substitui os testes de integração executados em Bun.

Com Bun instalado, execute na raiz:

```bash
bun test
```

A sessão desta entrega não tinha o runtime Bun instalado. Por isso, o smoke test `bun test` foi incluído para execução no ambiente do projeto, mas não foi marcado como executado nesta sessão.
