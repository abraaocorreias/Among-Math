# Prompt para o Antigravity — assets visuais da "Operação Nave Skeld"

> Cole o bloco abaixo inteiro no Antigravity. Peça primeiro só a **Etapa 1 (prancha de estilo)**;
> aprove o visual e só então peça as Etapas 2 e 3. Os caminhos já batem com o código do jogo.

---

```text
Você é diretor de arte de um jogo 2D. Gere os assets de "Operação Nave Skeld", um jogo
de dedução social numa nave espacial: tripulantes fazem tarefas, impostores sabotam, e
todo mundo corre pelas salas vistas de cima. É um jogo escolar de matemática, para
alunos de 12 a 15 anos, jogado no navegador em Chromebooks.

DIREÇÃO DE ARTE (siga à risca, é o que define a qualidade)
- Gênero visual: jogo mobile casual de nave espacial, visto de cima (top-down 3/4),
  no espírito dos party games espaciais de dedução social. Tom bem-humorado e fofo.
- Traço: ilustração vetorial 2D limpa, contorno escuro uniforme (#0A0F22, ~3 px na escala final),
  formas grandes e simples, sombreamento chapado em 2 tons + 1 brilho branco suave.
  Nada de 3D, nada de foto, nada de textura ruidosa, nada de "arte de IA" com detalhes
  derretidos. Bordas nítidas, simetria limpa, poucos elementos bem resolvidos.
- Personagens: astronautas cartunescos, corpo arredondado e compacto, capacete com
  viseira grande e brilhante, pernas curtas, mochila pequena. Fofos, expressivos pela
  postura (sem rosto desenhado dentro da viseira). Leitura perfeita em 40 px de altura.
- Cenário: salas de nave com piso de chapas metálicas, paredes grossas com profundidade,
  portas largas, luzes de cor por sala, objetos grandes e reconhecíveis.
- Paleta: espaço #050816/#0A0F26 · casco #1B2548/#2B3B6B/#3A4E86/#5B74B8 ·
  destaques ciano #00E5FF, verde #22FF88, amarelo #FFD60A, laranja #FF7A00,
  vermelho #FF2E54, magenta #D946EF.
- Consistência: TODOS os assets na mesma luz (vinda de cima-esquerda), mesmo contorno,
  mesma paleta, mesma perspectiva. Se um asset destoar da prancha aprovada, refaça.
- Use as artes oficiais de party games espaciais de dedução social apenas como
  referência de gênero, clima e legibilidade. Não reproduza personagens, logotipos,
  mapas ou sprites de nenhum jogo existente.

REGRAS TÉCNICAS
- WebP com fundo transparente (qualidade 85). Sem texto dentro das imagens
  (o jogo escreve os textos por cima, em português).
- Peso: ícones ≤ 15 KB, sprites ≤ 30 KB, fundos ≤ 150 KB; pacote total ≤ 1,2 MB.
- Sem sangue: tripulante eliminado = caído de lado com estrelinhas/faíscas, estilo desenho animado.

ETAPA 1 — PRANCHA DE ESTILO (entregue só isto primeiro)
- style-sheet.png (1920×1080): 3 tripulantes (vermelho, ciano, amarelo) em pé, andando
  e caídos; 1 sala completa (Cafeteria com mesas redondas) vista de cima; 1 terminal
  de tarefa; 1 botão de emergência; 1 painel de reparo com sirene.

ETAPA 2 — PERSONAGENS
- public/assets/avatars/astronaut-{cor}.webp — 128×128, de pé olhando à direita,
  pés centrados em (64, 116). Cores (nome do arquivo → cor do traje):
  terracota #FF2E54 (vermelho) · laranja #FF7A00 · ouro #FFD60A (amarelo) ·
  ocre #FFB703 (âmbar) · esmeralda #22FF88 (verde-lima) · pinho #10B981 (verde) ·
  ciano #00E5FF · ceu #38BDF8 (azul-claro) · oceano #2563EB (azul) · ameixa #9333EA (roxo) ·
  coral #FF3D9A (rosa) · bronze #B45309 (marrom) · grafite #475569 (preto) ·
  prata #94A3B8 · marfim #E2E8F0 (branco). Viseira de todos: #7CE8FF.
- public/assets/avatars/walk/astronaut-{cor}-walk.webp — 4 quadros de caminhada lado a lado, 512×128.
- public/assets/avatars/down/astronaut-{cor}-down.webp — caído de lado, 168×112.
- public/assets/avatars/ghost/astronaut-{cor}-ghost.webp — fantasma translúcido flutuando, 128×128.

ETAPA 3 — MAPA, OBJETOS E TELAS
- public/assets/map/floors/{sala}.webp — piso que se repete sem emenda, 128×128:
  reator, motores, eletrica, medbay, cafeteria, armazem, comunicacoes, hangares, navegacao.
- public/assets/map/props/{objeto}.webp — vistos de cima em 3/4, com sombra própria:
  reator-nucleo 64×96 · turbina 96×96 · mesa-redonda 128×80 · caixote 64×64 ·
  pilha-caixotes 96×80 · quadro-eletrico 64×56 · maca-medica 96×56 · scanner-chao 96×96 ·
  console-navegacao 96×64 · antena-parabolica 96×96 · nave-auxiliar 128×80 ·
  terminal-task 56×56 · botao-reuniao 64×64 · painel-reparo 64×64.
- public/assets/map/skeld-hull.webp — casco da nave visto de cima, 1600×960, bem escuro.
- public/assets/sectors/sector-{sala}.webp — ícone redondo 96×96 com o objeto principal da sala.
- public/assets/effects/emergency-meeting.webp (640×360) — megafone e linhas de impacto.
- public/assets/effects/elimination-effect.webp (640×360) — estrelinhas de nocaute.
- public/assets/effects/sabotage-alert.webp (640×360) — sirene vermelha girando.
- public/assets/effects/emergency-overlay.webp (1280×720) — moldura vermelha de alarme, centro transparente.
- public/assets/effects/repair-wires.webp (640×400) — caixa de fios aberta, 4 bornes de cada lado, sem fios.
- public/assets/effects/repair-sequence.webp (640×400) — painel com grade 3×2 de botões vazios.
- public/assets/roles/role-crewmate.webp, role-impostor.webp, role-ghost.webp — 512×320.
- public/assets/backgrounds/space-bg.webp — 1920×1080, nebulosa roxa e estrelas.
- public/assets/brand/logo-skeld.webp — 512×256, título "Operação Nave Skeld".

ENTREGA
- Zip com a árvore public/assets/ acima + assets-manifest.json (arquivo, dimensões, KB)
  + preview.png com tudo lado a lado.
```

---

## Depois de gerar

Copie a pasta `public/assets/` por cima da atual e me avise: eu ligo caminhada, corpo caído,
pisos e objetos no mapa e confiro o peso no build.
