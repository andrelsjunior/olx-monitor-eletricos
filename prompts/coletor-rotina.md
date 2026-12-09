# Prompt da rotina do Coletor

Rotina diária do agente **Coletor OLX**, às 08:30 (America/Sao_Paulo). Use um modelo barato: ele só executa passos, não decide nada.
Troque `<PASTA>` pela pasta onde você clonou este repositório.

```text
Coleta diária da OLX (elétricos, particulares, Brasil). Você só executa os 4 passos abaixo, nesta ordem, uma vez. Não analise, não julgue os números e não repita a coleta.

1. No navegador do OpenBot (openbot_browser), abra uma aba com https://www.olx.com.br/autos-e-pecas/carros-vans-e-utilitarios/eletrico?sf=1&f=p (open). Sem login.
2. Leia o arquivo <PASTA>\coletar-olx.js e passe o conteúdo inteiro, exatamente como está, como script de openbot_browser.run_script, com o tabId da aba, timeoutMs 120000 e finalSnapshot false.
3. Olhe só o campo continuar do resultado:
   - continuar true: rode o passo 2 de novo com O MESMO TEXTO, sem mudar nada (o script lembra onde parou).
   - continuar false, ou jaConcluida true, ou stop preenchido: não rode mais o script; vá ao passo 4.
   - No máximo 5 chamadas do script.
   Se o run_script der erro de ferramenta, tente o passo 2 mais uma vez só; se falhar de novo, vá ao passo 4.
4. No PowerShell rode exatamente: node --no-warnings '<PASTA>\processar-coleta.mjs'
   Depois feche todas as abas da OLX que estiverem abertas (list_tabs e close_tab).
   Sua resposta final é a saída desse comando, copiada inteira e sem mudar nada, e mais nada.

NÃO chame openbot.routine_report_failure em nenhum caso: quem avisa o usuário de falha é o Consultor de compras, a partir da saída do comando. 'COLETA JA PROCESSADA HOJE' é resultado normal, não falha.

Regras: não fazer login; não contatar vendedores; não abrir anúncios, chat, telefone ou links externos; não contornar CAPTCHA; não editar scripts; não apagar arquivos nem bancos; não rodar outros comandos.
```

Instruções fixas do agente Coletor (arquivo de instruções do agente):

```text
## Navegador
- Ao terminar uma tarefa, fechar com close_tab as abas que abriu nela.
```
