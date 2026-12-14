import {
  MissionModule,
  SabotageDefinition,
  SabotageId,
  TaskDefinition,
} from '../types/game';

/**
 * Catálogo público de tarefas da sequência didática "Operação Nave Skeld".
 * SEGURANÇA: Nenhum gabarito ou resposta correta é incluído aqui (tudo é validado no Postgres via RPC).
 */
export const TASKS_CATALOG: Record<string, TaskDefinition> = {
  cafeteria_combustivel: {
    id: 'cafeteria_combustivel',
    sectorId: 'cafeteria',
    title: 'Misturar o Combustível Líquido',
    subtitle: 'Task 1 · Cafeteria',
    description:
      'ALERTA NA CAFETERIA: A máquina de energia espacial quebrou. A receita padrão é 1 galão de cristal para 3 galões de água pura.',
    instructions:
      'Calcule quantos galões de água pura são necessários para 2 galões de cristal e depois para 10 galões de cristal.',
    mathTopic: 'Proporcionalidade Direta',
    difficulty: 1,
    estimatedSeconds: 40,
    progressWeight: 1,
    kind: 'fuel_ratio',
    fuelConfig: {
      crystalBase: 1,
      waterBase: 3,
      targetCrystalsA: 2,
      targetCrystalsB: 10,
    },
  },

  cafeteria_falsa_proporcao: {
    id: 'cafeteria_falsa_proporcao',
    sectorId: 'cafeteria',
    title: 'Ejetar a Falsa Proporção',
    subtitle: 'Reunião #1 · Cafeteria',
    description:
      'SUSPEITO DETECTADO: Um tripulante afirmou que duas grandezas crescem em proporção, mas pode ser uma armadilha do Impostor.',
    instructions:
      'Analise a fala suspeita, vote se é Tripulante ou Impostor e selecione a justificativa matemática correta.',
    mathTopic: 'Proporcionalidade vs. Não-Proporção',
    difficulty: 1,
    estimatedSeconds: 35,
    progressWeight: 1,
    kind: 'false_proportion_triage',
    triageConfig: {
      statement:
        '"Se um astronauta de 5 anos calça bota 28, com 10 anos ele vai calçar bota 56!"',
      justifications: [
        {
          id: 'idade_pe_nao_proporcional',
          text: 'Impostor: idade e tamanho do pé não crescem no mesmo ritmo (não há proporcionalidade direta).',
        },
        {
          id: 'dobrou_idade_dobra_pe',
          text: 'Tripulante: se a idade dobrou de 5 para 10, o número da bota também sempre dobra.',
        },
        {
          id: 'somar_cinco',
          text: 'Tripulante: bastaria somar 5 ao tamanho da bota.',
        },
      ],
    },
  },

  armazem_calibracao: {
    id: 'armazem_calibracao',
    sectorId: 'armazem',
    title: 'Calibrar o Painel 2×2',
    subtitle: 'Task 2 · Armazém',
    description:
      'No Painel A (Pilhas), você resolve de cabeça. No Painel B (Créditos Espaciais), ative a Regra da Cruz no Painel de Calibração 2×2.',
    instructions:
      'Fase 1: descubra quantas pilhas há em 6 caixas (sabendo que 2 caixas têm 14 pilhas). Fase 2: monte o Painel 2×2 para 3 módulos = 15 créditos e 5 módulos = x.',
    mathTopic: 'Proporção Mental e Regra de Três (Painel 2×2)',
    difficulty: 2,
    estimatedSeconds: 60,
    progressWeight: 1,
    kind: 'warehouse_two_stage',
    warehouseStageAConfig: {
      leftHeader: 'Caixas',
      rightHeader: 'Pilhas',
      topLeft: 2,
      topRight: 14,
      bottomLeft: 6,
    },
    panelSpec: {
      leftColHeader: 'Módulos',
      rightColHeader: 'Créditos',
      availableTokens: [3, 15, 5, 'x'],
    },
  },

  motores_abastecer: {
    id: 'motores_abastecer',
    sectorId: 'motores',
    title: 'Abastecer Turbinas dos Motores',
    subtitle: 'Task 3A · Motores',
    description:
      'Na Sala dos Motores, 2 galões de energia geram 12 horas de voo. Precisamos calcular quantas horas geram 5 galões.',
    instructions:
      'Preencha o Painel 2×2 mantendo galões na coluna da esquerda e horas na coluna da direita, cruze a diagonal cheia e divida pelo termo isolado.',
    mathTopic: 'Regra de Três Simples Direta',
    difficulty: 2,
    estimatedSeconds: 50,
    progressWeight: 1,
    kind: 'panel_2x2',
    panelSpec: {
      leftColHeader: 'Galões',
      rightColHeader: 'Horas de Voo',
      rightUnit: 'horas',
      availableTokens: [2, 12, 5, 'x'],
    },
  },

  navegacao_asteroides: {
    id: 'navegacao_asteroides',
    sectorId: 'navegacao',
    title: 'Destruir Asteroides',
    subtitle: 'Task 3B · Navegação',
    description:
      'Na Navegação, em 3 minutos o canhão destrói 6 asteroides. Em 4 minutos, quantos asteroides destrói mantendo o mesmo ritmo?',
    instructions:
      'Organize Tempo (min) e Asteroides no Painel 2×2 e encontre o código de liberação do canhão.',
    mathTopic: 'Regra de Três Simples Direta',
    difficulty: 2,
    estimatedSeconds: 50,
    progressWeight: 1,
    kind: 'panel_2x2',
    panelSpec: {
      leftColHeader: 'Tempo (min)',
      rightColHeader: 'Asteroides',
      rightUnit: 'asteroides',
      availableTokens: [3, 6, 4, 'x'],
    },
  },

  eletrica_aquecimento: {
    id: 'eletrica_aquecimento',
    sectorId: 'eletrica',
    title: 'Religar Fiação Paralela (Introdução)',
    subtitle: 'Task 4 · Elétrica',
    description:
      'SABOTAGEM NA ELÉTRICA: As luzes apagaram! Os 2 cabos principais estão cortados por 3 dutos de proteção perfeitamente paralelos.',
    instructions:
      'Cada faixa entre dutos paralelos é um ANDAR (uma linha do Painel 2×2). Cada fio inclinado é uma coluna. Não misture o andar de cima com o de baixo!',
    mathTopic: 'Teorema de Tales (Introdução)',
    difficulty: 3,
    estimatedSeconds: 60,
    progressWeight: 1,
    kind: 'tales_panel_2x2',
    talesDiagram: {
      parallelBarsLabel: '3 dutos paralelos',
      leftLineLabel: 'Fio 1',
      rightLineLabel: 'Fio 2',
      leftTop: 2,
      leftBottom: 4,
      rightTop: 3,
      rightBottom: 'x',
    },
    panelSpec: {
      leftColHeader: 'Fio 1',
      rightColHeader: 'Fio 2',
      availableTokens: [2, 4, 3, 'x'],
      isTalesParallelFloors: true,
      rowLabels: ['Andar Superior', 'Andar Inferior'],
    },
  },

  eletrica_nivel1: {
    id: 'eletrica_nivel1',
    sectorId: 'eletrica',
    title: 'Consertar Fiação Paralela — Nível 1',
    subtitle: 'Task 5 (Nível 1) · Elétrica',
    description:
      'Reparo de emergência nos 3 dutos paralelos da Elétrica. Fio Esquerdo: 2 (cima) e 6 (baixo). Fio Direito: 3 (cima) e x (baixo).',
    instructions:
      'Copie os valores de cada andar do desenho para a mesma linha do Painel 2×2 e calcule o código de liberação x.',
    mathTopic: 'Teorema de Tales',
    difficulty: 3,
    estimatedSeconds: 65,
    progressWeight: 1,
    kind: 'tales_panel_2x2',
    talesDiagram: {
      parallelBarsLabel: '3 dutos paralelos',
      leftLineLabel: 'Fio Esquerdo',
      rightLineLabel: 'Fio Direito',
      leftTop: 2,
      leftBottom: 6,
      rightTop: 3,
      rightBottom: 'x',
    },
    panelSpec: {
      leftColHeader: 'Fio Esquerdo',
      rightColHeader: 'Fio Direito',
      availableTokens: [2, 6, 3, 'x'],
      isTalesParallelFloors: true,
      rowLabels: ['Andar Superior', 'Andar Inferior'],
    },
  },

  reator_nivel2: {
    id: 'reator_nivel2',
    sectorId: 'reator',
    title: 'Equilibrar Barras do Reator — Nível 2',
    subtitle: 'Task 5 (Nível 2) · Reator',
    description:
      '3 barras paralelas de energia cortam 2 cabos principais. Cabo Esquerdo: x (cima) e 10 (baixo). Cabo Direito: 4 (cima) e 8 (baixo).',
    instructions:
      'Atenção: x está no andar de cima do Cabo Esquerdo! Mantenha o mesmo andar na mesma linha do Painel 2×2.',
    mathTopic: 'Teorema de Tales',
    difficulty: 3,
    estimatedSeconds: 65,
    progressWeight: 1,
    kind: 'tales_panel_2x2',
    talesDiagram: {
      parallelBarsLabel: '3 barras paralelas',
      leftLineLabel: 'Cabo Esquerdo',
      rightLineLabel: 'Cabo Direito',
      leftTop: 'x',
      leftBottom: 10,
      rightTop: 4,
      rightBottom: 8,
    },
    panelSpec: {
      leftColHeader: 'Cabo Esquerdo',
      rightColHeader: 'Cabo Direito',
      availableTokens: ['x', 10, 4, 8],
      isTalesParallelFloors: true,
      rowLabels: ['Andar Superior', 'Andar Inferior'],
    },
  },

  hangares_nivel3: {
    id: 'hangares_nivel3',
    sectorId: 'hangares',
    title: 'Medir Asas dos Hangares — Nível 3',
    subtitle: 'Task 5 (Nível 3) · Hangares',
    description:
      '2 hangares ficam entre linhas paralelas ligando as Asas A e B. Asa A mede 10 m e 15 m. Asa B mede 12 m e x.',
    instructions:
      'Transfira os trechos das Asas A e B para o Painel 2×2 mantendo os trechos correspondentes no mesmo andar.',
    mathTopic: 'Teorema de Tales',
    difficulty: 3,
    estimatedSeconds: 70,
    progressWeight: 1,
    kind: 'tales_panel_2x2',
    talesDiagram: {
      parallelBarsLabel: 'Docas paralelas',
      leftLineLabel: 'Asa A',
      rightLineLabel: 'Asa B',
      leftTop: 10,
      leftBottom: 15,
      rightTop: 12,
      rightBottom: 'x',
      unit: 'm',
    },
    panelSpec: {
      leftColHeader: 'Asa A (m)',
      rightColHeader: 'Asa B (m)',
      rightUnit: 'm',
      availableTokens: [10, 15, 12, 'x'],
      isTalesParallelFloors: true,
      rowLabels: ['Trecho 1', 'Trecho 2'],
    },
  },

  comunicacoes_sombras: {
    id: 'comunicacoes_sombras',
    sectorId: 'comunicacoes',
    title: 'Calibrar Torre pelas Sombras',
    subtitle: 'Task 6 · Comunicações',
    description:
      'COMUNICAÇÃO PERDIDA: Os raios do sol chegam paralelos (Tales), gerando altura e sombra proporcionais. Antena reserva de 2 m projeta sombra de 3 m; no mesmo instante, a torre principal projeta sombra de 12 m.',
    instructions:
      'Monte o Painel 2×2 (Altura Real × Sombra) e descubra a altura da torre principal em metros.',
    mathTopic: 'Integração: Tales + Proporção + Regra de Três',
    difficulty: 4,
    estimatedSeconds: 75,
    progressWeight: 1,
    kind: 'shadows_panel_2x2',
    shadowsDiagram: {
      smallObjectLabel: 'Antena Reserva',
      smallHeight: 2,
      smallShadow: 3,
      tallObjectLabel: 'Torre Principal',
      tallHeight: 'x',
      tallShadow: 12,
      unit: 'm',
    },
    panelSpec: {
      leftColHeader: 'Altura Real (m)',
      rightColHeader: 'Sombra (m)',
      leftUnit: 'm',
      availableTokens: [2, 3, 'x', 12],
      rowLabels: ['Antena Reserva', 'Torre Principal'],
    },
  },

  medbay_scan: {
    id: 'medbay_scan',
    sectorId: 'medbay',
    title: 'Passar no Scan da Ala Médica',
    subtitle: 'Task Final · MedBay',
    description:
      'Para provar que você é um Tripulante e fechar o Scan Médico, complete os 3 níveis do Scanner: Oxigênio, Escudos e Fiação Paralela.',
    instructions:
      'Conclua cada nível do scan com atenção. Ao final da partida, seu relatório indicará se houve algum bug na montagem, multiplicação ou divisão.',
    mathTopic: 'Avaliação Integrada (Proporção, Regra de Três e Tales)',
    difficulty: 4,
    estimatedSeconds: 90,
    progressWeight: 1,
    kind: 'medbay_scan',
    medbayScans: [
      {
        id: 'scan1_oxigenio',
        title: 'Scan 1 — Oxigênio (Proporção)',
        mathTopic: 'Proporcionalidade Direta',
        prompt:
          '1 cápsula contém 4 cristais de O₂. Quantos cristais há em 3 cápsulas e em 5 cápsulas?',
        kind: 'double_ratio',
        doubleRatio: {
          unitLabel: 'cápsulas',
          basePerUnit: 4,
          qtyA: 3,
          qtyB: 5,
        },
      },
      {
        id: 'scan2_escudos',
        title: 'Scan 2 — Escudos (Regra de Três)',
        mathTopic: 'Regra de Três Simples Direta',
        prompt:
          '4 baterias recarregam 20% do escudo. Quantos % recarregam 7 baterias?',
        kind: 'panel_2x2',
        panelSpec: {
          leftColHeader: 'Baterias',
          rightColHeader: 'Escudo (%)',
          rightUnit: '%',
          availableTokens: [4, 20, 7, 'x'],
        },
      },
      {
        id: 'scan3_eletrica',
        title: 'Scan 3 — Elétrica (Teorema de Tales)',
        mathTopic: 'Teorema de Tales',
        prompt:
          'Fiação paralela com medidas 4 e 6 no cabo esquerdo; 6 e x no cabo direito.',
        kind: 'panel_2x2',
        talesDiagram: {
          parallelBarsLabel: '3 dutos paralelos',
          leftLineLabel: 'Cabo Esquerdo',
          rightLineLabel: 'Cabo Direito',
          leftTop: 4,
          leftBottom: 6,
          rightTop: 6,
          rightBottom: 'x',
        },
        panelSpec: {
          leftColHeader: 'Cabo Esquerdo',
          rightColHeader: 'Cabo Direito',
          availableTokens: [4, 6, 6, 'x'],
          isTalesParallelFloors: true,
          rowLabels: ['Andar Superior', 'Andar Inferior'],
        },
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // Estações de DESAFIO RÁPIDO (0008) — Potenciação e Radiciação (8º/9º ano).
  // 10–40 s, 1–2 interações. A pergunta é sorteada no servidor (variante por aluno);
  // nenhuma resposta fica no catálogo público.
  // ---------------------------------------------------------------------------
  pot_cartas_energia: {
    id: 'pot_cartas_energia',
    sectorId: 'reator',
    title: 'Cartas de Energia',
    subtitle: 'Potenciação · Reator',
    description: 'O núcleo do reator só aceita a carta com o valor exato da potência.',
    instructions: 'Toque na carta com o valor certo da potência.',
    mathTopic: 'Potenciação',
    difficulty: 1,
    estimatedSeconds: 15,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'potenciacao', families: ['P1'], interaction: 'Escolher 1 de 4 cartas' },
  },
  pot_expoente_perdido: {
    id: 'pot_expoente_perdido',
    sectorId: 'eletrica',
    title: 'Expoente Perdido',
    subtitle: 'Potenciação · Elétrica',
    description: 'Um fusível apagou o expoente do painel elétrico.',
    instructions: 'Digite o expoente que falta para a igualdade ficar certa.',
    mathTopic: 'Potenciação',
    difficulty: 2,
    estimatedSeconds: 20,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'potenciacao', families: ['P2'], interaction: 'Digitar 1 número' },
  },
  pot_fusao_reatores: {
    id: 'pot_fusao_reatores',
    sectorId: 'motores',
    title: 'Fusão de Reatores',
    subtitle: 'Potenciação · Motores',
    description: 'Os motores fundem potências de mesma base: aplique a propriedade certa.',
    instructions: 'Escolha o expoente resultante (multiplicação, divisão, potência de potência, a⁰ e a¹).',
    mathTopic: 'Potenciação',
    difficulty: 2,
    estimatedSeconds: 25,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'potenciacao', families: ['P3'], interaction: 'Escolher 1 de 4 cartas' },
  },
  pot_ejetar_erro: {
    id: 'pot_ejetar_erro',
    sectorId: 'cafeteria',
    title: 'Ejetar o Erro (Potências)',
    subtitle: 'Potenciação · Cafeteria',
    description: 'O Impostor plantou uma igualdade falsa no mural da Cafeteria.',
    instructions: 'Toque na única igualdade FALSA e ejete-a.',
    mathTopic: 'Potenciação',
    difficulty: 1,
    estimatedSeconds: 20,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'potenciacao', families: ['P4'], interaction: 'Tocar na igualdade falsa' },
  },
  pot_distancia_estelar: {
    id: 'pot_distancia_estelar',
    sectorId: 'navegacao',
    title: 'Distância Estelar',
    subtitle: 'Potenciação · Navegação',
    description: 'A rota estelar usa potências de 10 para distâncias enormes.',
    instructions: 'Escolha o número igual à potência de 10.',
    mathTopic: 'Potenciação',
    difficulty: 1,
    estimatedSeconds: 15,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'potenciacao', families: ['P5'], interaction: 'Escolher 1 de 4 cartas' },
  },
  pot_comparador: {
    id: 'pot_comparador',
    sectorId: 'comunicacoes',
    title: 'Comparador de Escudos',
    subtitle: 'Potenciação · Comunicações',
    description: 'Dois escudos de energia precisam ser comparados.',
    instructions: 'Escolha >, < ou = entre as duas potências.',
    mathTopic: 'Potenciação',
    difficulty: 2,
    estimatedSeconds: 20,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'potenciacao', families: ['P6'], interaction: 'Escolher 1 sinal' },
  },
  rad_raiz_exata: {
    id: 'rad_raiz_exata',
    sectorId: 'medbay',
    title: 'Raiz Exata',
    subtitle: 'Radiciação · MedBay',
    description: 'O scanner médico calibra pela raiz quadrada exata.',
    instructions: 'Toque na carta com o valor da raiz (até √625).',
    mathTopic: 'Radiciação',
    difficulty: 1,
    estimatedSeconds: 15,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'radiciacao', families: ['R1'], interaction: 'Escolher 1 de 4 cartas' },
  },
  rad_nucleo_reator: {
    id: 'rad_nucleo_reator',
    sectorId: 'reator',
    title: 'Núcleo do Reator',
    subtitle: 'Radiciação · Reator',
    description: 'O código do núcleo é a raiz quadrada exata exibida.',
    instructions: 'Digite o valor da raiz quadrada exata.',
    mathTopic: 'Radiciação',
    difficulty: 2,
    estimatedSeconds: 20,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'radiciacao', families: ['R1F'], interaction: 'Digitar 1 número' },
  },
  rad_painel_quadrado: {
    id: 'rad_painel_quadrado',
    sectorId: 'armazem',
    title: 'Painel Quadrado',
    subtitle: 'Radiciação · Armazém',
    description: 'Um painel solar quadrado precisa de moldura: descubra o lado pela área.',
    instructions: 'Digite o lado do quadrado a partir da área (lado × lado = área).',
    mathTopic: 'Radiciação',
    difficulty: 2,
    estimatedSeconds: 20,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'radiciacao', families: ['R2'], interaction: 'Digitar 1 número' },
  },
  rad_pareamento: {
    id: 'rad_pareamento',
    sectorId: 'hangares',
    title: 'Pareamento de Raízes',
    subtitle: 'Radiciação · Hangares',
    description: 'Cada área quadrada do hangar tem o seu lado correspondente.',
    instructions: 'Ligue as 3 áreas às suas raízes quadradas.',
    mathTopic: 'Radiciação',
    difficulty: 2,
    estimatedSeconds: 35,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'radiciacao', families: ['R3'], interaction: 'Ligar 3 pares' },
  },
  rad_ejetar_erro: {
    id: 'rad_ejetar_erro',
    sectorId: 'cafeteria',
    title: 'Ejetar o Erro (Raízes)',
    subtitle: 'Radiciação · Cafeteria',
    description: 'O Impostor espalhou uma raiz errada no mural.',
    instructions: 'Toque na única raiz FALSA e ejete-a.',
    mathTopic: 'Radiciação',
    difficulty: 2,
    estimatedSeconds: 20,
    progressWeight: 1,
    kind: 'quick_station',
    quickStation: { topic: 'radiciacao', families: ['R4'], interaction: 'Tocar na raiz falsa' },
  },
};

/** Tasks da sequência original (Proporção, Regra de Três, Tales): módulo "completa". */
const LEGACY_TASK_IDS = Object.values(TASKS_CATALOG)
  .filter((t) => t.kind !== 'quick_station')
  .map((t) => t.id);

export const MODULE_METADATA: Record<
  MissionModule,
  {
    label: string;
    subtitle: string;
    taskIds: string[];
    totalBlocks: number;
  }
> = {
  aula1: {
    label: 'Aula 1 — Suprimentos e Motores',
    subtitle: 'Proporcionalidade e Regra de Três (Tasks 1 a 3)',
    taskIds: [
      'cafeteria_combustivel',
      'cafeteria_falsa_proporcao',
      'armazem_calibracao',
      'motores_abastecer',
      'navegacao_asteroides',
    ],
    totalBlocks: 5,
  },
  aula2: {
    label: 'Aula 2 — Elétrica, Reator e Hangares',
    subtitle: 'Teorema de Tales nos Painéis 2×2 (Tasks 4 e 5)',
    taskIds: [
      'eletrica_aquecimento',
      'eletrica_nivel1',
      'reator_nivel2',
      'hangares_nivel3',
    ],
    totalBlocks: 4,
  },
  aula3: {
    label: 'Aula 3 — Comunicações e Ala Médica',
    subtitle: 'Sombras (Tales+Proporção) + Scan Diagnóstico (Tasks 6 e Final)',
    taskIds: ['comunicacoes_sombras', 'medbay_scan'],
    totalBlocks: 4,
  },
  turbo: {
    label: 'Modo Turbo (2 Aulas · 5 Blocos)',
    subtitle: 'Cafeteria, Armazém+Motores, Elétrica+Hangares, Sombras e MedBay',
    taskIds: [
      'cafeteria_combustivel',
      'cafeteria_falsa_proporcao',
      'armazem_calibracao',
      'motores_abastecer',
      'eletrica_nivel1',
      'hangares_nivel3',
      'comunicacoes_sombras',
      'medbay_scan',
    ],
    totalBlocks: 5,
  },
  completa: {
    label: 'Operação Completa Skeld (7 Blocos)',
    subtitle: 'Todas as tarefas integradas da sequência didática',
    taskIds: LEGACY_TASK_IDS,
    totalBlocks: 7,
  },
  potenciacao: {
    label: 'Potenciação Relâmpago (6 Estações)',
    subtitle: 'Potências, propriedades e pegadinhas · 10–25 s por estação',
    taskIds: [
      'pot_cartas_energia',
      'pot_expoente_perdido',
      'pot_fusao_reatores',
      'pot_ejetar_erro',
      'pot_distancia_estelar',
      'pot_comparador',
    ],
    totalBlocks: 6,
  },
  radiciacao: {
    label: 'Radiciação Relâmpago (5 Estações)',
    subtitle: 'Raízes exatas até √625, área ↔ lado e pareamento · 15–35 s',
    taskIds: [
      'rad_raiz_exata',
      'rad_nucleo_reator',
      'rad_painel_quadrado',
      'rad_pareamento',
      'rad_ejetar_erro',
    ],
    totalBlocks: 5,
  },
  pot_rad: {
    label: 'Potência & Raiz (6 Estações)',
    subtitle: 'Mistura rápida de Potenciação e Radiciação',
    taskIds: [
      'pot_cartas_energia',
      'pot_fusao_reatores',
      'pot_ejetar_erro',
      'rad_raiz_exata',
      'rad_painel_quadrado',
      'rad_pareamento',
    ],
    totalBlocks: 6,
  },
};

export const SABOTAGES_CATALOG: Record<SabotageId, SabotageDefinition> = {
  sabotage_cafeteria: {
    id: 'sabotage_cafeteria',
    sectorId: 'cafeteria',
    title: 'Falsa Proporção na Cafeteria',
    impostorPrompt:
      'Acerte 1 desafio rápido para liberar esta sabotagem (sabotar exige domínio do conteúdo).',
    crewmatePrompt:
      'EMERGÊNCIA! Pane na Cafeteria: religuem os fios lá e façam a sequência de estabilização na Navegação — dois tripulantes, ao mesmo tempo!',
    durationSeconds: 45,
    partnerSectorId: 'navegacao',
    triageConfig: {
      statement:
        '"Se um astronauta de 5 anos calça bota 28, com 10 anos ele vai calçar bota 56!"',
      justifications: [
        {
          id: 'sab_opt_ritmo',
          text: 'Idade e tamanho do pé não crescem no mesmo ritmo (não é proporcional).',
        },
        {
          id: 'sab_opt_dobro',
          text: 'A conta está certa porque 28 × 2 = 56.',
        },
      ],
    },
  },
  sabotage_eletrica: {
    id: 'sabotage_eletrica',
    sectorId: 'eletrica',
    title: 'Curto-Circuito na Elétrica',
    impostorPrompt:
      'Acerte 1 desafio rápido para liberar o curto-circuito na Elétrica.',
    crewmatePrompt:
      'EMERGÊNCIA! Curto na Elétrica: religuem os fios lá e façam a sequência de estabilização no Reator — dois tripulantes, ao mesmo tempo!',
    durationSeconds: 45,
    partnerSectorId: 'reator',
    talesDiagram: {
      parallelBarsLabel: '3 dutos paralelos',
      leftLineLabel: 'Fio E',
      rightLineLabel: 'Fio D',
      leftTop: 2,
      leftBottom: 6,
      rightTop: 3,
      rightBottom: 'x',
    },
    panelSpec: {
      leftColHeader: 'Fio E',
      rightColHeader: 'Fio D',
      availableTokens: [2, 6, 3, 'x'],
      isTalesParallelFloors: true,
      rowLabels: ['Andar Superior', 'Andar Inferior'],
    },
  },
};

export function getTasksForModule(module: MissionModule): TaskDefinition[] {
  return MODULE_METADATA[module].taskIds.map((id) => TASKS_CATALOG[id]);
}
