# Handoff jam-653

## O que mudou

As dependências foram atualizadas para fechar os 81 alertas Dependabot: `next` 16.4.6,
`@sentry/nextjs` 10.75.2, `zod`, `vitest`, `shadcn`, `vite` e os pacotes transitivos.
Três overrides novos em `package.json`: zod 4 abaixo de 4.6.6, glob 13 e o esbuild de
`@esbuild-kit/core-utils`.

## Porque nenhum utilizador vê a diferença

Todas as subidas diretas ficam na mesma versão major. As APIs que a app usa não mudam.
As duas subidas major (glob, esbuild) são de ferramentas de build e de desenvolvimento.

## Next action

O operador testa o preview e marca Ready to merge.

## How to test

Abra o preview e navegue pelo site em PT e EN: início, experiências, reservar e blog.
Entre na consola de admin. Tudo deve funcionar como antes.

## Blockers

- none

## Do not touch

- none
