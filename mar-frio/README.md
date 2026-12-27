# Mar frio: ROM hidrodinâmico de um navio em ondas

Visualização 3D interativa de um navio em mar frio e turbulento, entre montanhas nevadas. Roda no navegador com HTML, CSS, JavaScript e Three.js por CDN, sem etapa de build.

> **O que é:** um modelo de ordem reduzida (ROM) com visualização em tempo real e comparação com dados pré-calculados.
> **O que não é:** um solver de Navier-Stokes 3D, nem ferramenta de projeto. O modelo não foi validado contra ensaios ou CFD.

## Rodar

Módulos ES exigem um servidor HTTP; abrir o `index.html` direto do disco não funciona.

```
python -m http.server 8128
```

Depois, abra `http://localhost:8128`. Testes numéricos (Node 22 ou mais novo):

```
node --test
```

## Modelo do mar (`src/oceanModel.js`)

- 4 a 8 ondas de Gerstner, águas profundas: `ω² = g·k`.
- Espectro JONSWAP (γ = 3,3) discretizado com energia preservada: `Σ aᵢ²/2 = Hs²/16`.
- `Hs` e `Tp` calculados do vento e do fetch (leis de crescimento JONSWAP/SPM 1984, usando U10 direto) ou definidos à mão.
- Gradiente, jacobiano e velocidade orbital analíticos. O shader calcula as normais por pixel.
- Espuma onde o jacobiano fica abaixo do quantil que reproduz a cobertura de Monahan e O'Muircheartaigh (1980).
- CPU e GPU repetem a mesma formulação e recebem os mesmos coeficientes.

As ondulações curtas do modo realista são ruído decorativo. Os modos científicos (altura, inclinação e velocidade orbital) não as incluem. Altura e inclinação somam a esteira de Kelvin; a velocidade orbital, não.

## Modelo do navio (`src/shipModel.js`)

Heave, pitch e roll como massa-mola-amortecedor, com excitação por movimento relativo:

```
(m + A)·q'' = c·(q_onda − q) + b·(q_onda' − q') + A·q_onda''
```

- Quatro sondas (proa, popa, bombordo, boreste) leem a superfície. Os braços são escolhidos para reproduzir a rigidez hidrostática do casco.
- Cada componente de onda é filtrada pelo comprimento, pela boca e pelo calado (`sinc` e `e^{−kT}`).
- Velocidade: potência efetiva constante contra atrito ITTC-57, resistência residual ilustrativa e resistência adicional STAWAVE-1. A STAWAVE-1 vale para mar de proa até ±45° e Hs até cerca de 2,1 m neste casco. **O estado inicial da página (Hs ≈ 4 m) já é extrapolação.**
- A velocidade se ajusta em cerca de 10 s, mais rápido que um navio real, para a demonstração.

| Navio fictício | |
|---|---|
| L × B × T | 90 × 15 × 5 m |
| Cb, GM | 0,70 e 1,0 m |
| Períodos naturais | heave 5,8 s, pitch 5,5 s, roll 12,5 s |

### Limitações

- Sem turbulência, viscosidade local, quebra de onda, água no convés, difração ou memória do fluido.
- Sem surge, sway e yaw. Massas adicionais e amortecimentos são constantes típicas, não calculadas.
- A esteira de Kelvin, a onda de proa, a espuma do casco e a faixa molhada são só visuais e não realimentam a dinâmica.

## Comparação com CFD (`src/cfdData.js`)

Em "Comparar com CFD", carregue um JSON ou CSV de até 2 MB. O arquivo não sai do navegador.

- **Pressão:** `x/L` de 0 (proa) a 1 (popa) e `Cp`. Referência: escoamento potencial em esferoide prolato equivalente.
- **Esteira:** `x/L` a partir do espelho de popa e `η/L` na linha de centro. Referência: ondas transversais de Kelvin. Exige `froude`.

```json
{
  "meta": { "title": "Caso 1", "source": "OpenFOAM, malha 4M", "froude": 0.21 },
  "pressure": { "x_over_L": [0, 0.5, 1], "cp": [1, -0.08, 0.2] },
  "wake": { "x_over_L": [0, 0.1, 0.2], "eta_over_L": [0.008, -0.005, 0.001] }
}
```

Os arquivos em `data/` são **sintéticos**, gerados por `tools/gerar-exemplo.mjs`. Servem para mostrar o formato e não são resultado de CFD.

## Publicar no GitHub Pages

Todos os caminhos são relativos, então o site funciona na raiz do repositório ou em uma subpasta. Envie os arquivos e ative *Settings → Pages → Deploy from a branch*. O `.nojekyll` dispensa o Jekyll.

## Estrutura

```
index.html            página e textos
src/main.js           cena, laço e interface
src/oceanModel.js     modelo do mar (CPU e GLSL)
src/shipModel.js      dinâmica e resistência do navio
src/cfdData.js        leitura de JSON/CSV e modelos analíticos
src/shaders.js        água, céu e montanhas
src/environment.js    malhas do ambiente, neve e borrifo
src/contact.js        linha d'água, casco molhado, espuma do casco e reflexo do navio
src/shipMesh.js       navio procedural: casco, superestrutura, convés e texturas
src/charts.js         gráficos
src/boot.js           diálogos e fallback sem WebGL
tests/                testes numéricos
```
