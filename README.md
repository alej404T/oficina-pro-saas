# Oficina Pro SaaS

Aplicativo SaaS multi-oficina para donos de oficina e mecanicos.

## O que esta pronto

- Login com senha criptografada, sessao por token e cookie seguro.
- Tres perfis: admin global, dono da oficina e mecanico.
- Admin cadastra novas oficinas e usuarios sem criar outro app.
- Dono ve tudo da propria oficina.
- Mecanico registra e enxerga apenas os proprios servicos e pontos.
- Cadastro de servico com placa, OS opcional, responsavel, mao de obra e descricao.
- Exportacao de PDF por servico com nome da oficina.
- Registro de ponto de entrada e saida.
- Historico de auditoria para logins, cadastros, pontos e PDFs.
- Salviano Motos pre-cadastrada.

## Acessos de demonstracao

- Admin global: `admin` / `teste123`
- Dono Salviano Motos: `dono` / `teste123`
- Daniel: `daniel` / `teste123`
- Zé: `ze` / `teste123`
- Branco: `branco` / `teste123`
- Patrick: `patrick` / `teste123`

## Como rodar

```bash
npm install
npm start
```

Depois abra:

```text
http://localhost:3100
```

## Banco e seguranca

Este pacote usa SQLite para demonstracao e MVP local. Para vender em producao, use PostgreSQL gerenciado com backup automatico, criptografia em repouso, SSL, firewall, monitoramento e politica de recuperacao. Nenhum banco e "impossivel de violar", mas a arquitetura foi preparada para seguranca forte: senhas com bcrypt, separacao por oficina, perfis de acesso, logs de auditoria e validacao de dados.

Variaveis recomendadas em producao:

```text
NODE_ENV=production
JWT_SECRET=uma-chave-grande-com-no-minimo-64-caracteres
PORT=3100
```

## Testes

```bash
npm test
```

Os testes cobrem login, painel do dono, registro isolado por mecanico, cadastro de oficina pelo admin e PDF protegido.

## Observacao

Este projeto foi criado para aprendizado e portfolio. Para uso comercial, ainda e necessario revisar infraestrutura, backups, monitoramento, LGPD e seguranca operacional.
