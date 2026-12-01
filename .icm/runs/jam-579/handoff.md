# Handoff jam-579

## Cause

`web/src/lib/sales.ts` formatou o total do cartão de reserva com o locale `"en"`, porque cada chamada do admin escolhia o seu próprio locale.

## Correção

- `formatAdminPrice(cents, currency)` em `web/src/lib/money.ts` formata sempre em pt-PT.
- Todos os valores em dinheiro do admin usam esta função: o quadro Vendas, a página do lead, "Para faturar", os diálogos de cancelamento e reembolso, o cartão do orçamento e as mensagens das ações.
- Os valores mostrados não mudam, exceto o cartão de reserva do quadro Vendas.

## Next action

O operador testa a preview e marca Ready to merge. Depois diz `release JAM-579`.

## How to test

Abra `/admin/sales` na preview. Um cartão com uma reserva do site mostra o total como "124 €", com o símbolo depois do valor. A página do lead e os cartões de lead mostram o mesmo formato que antes.

## Blockers

- none

## Do not touch

- none
