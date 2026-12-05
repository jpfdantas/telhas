# <img src="icons/telhas.svg" width="28" height="28" alt="Telhas"> Telhas (`51.0.0`)

Gestor de janelas minimalista para **GNOME Shell 51** (`GJS 1.90` ESM) com preferências em **GTK 4.24** e **Libadwaita 1.10**, inspirado no fluxo de produtividade do **COSMIC / Pop Shell**.

## Proposta

- **Zero-config**: instale e ative. Sem divisões verticais ou árvores complexas.
- **No máximo 2 janelas por workspace horizontal**:
  - **1 janela**: ocupa 100% da área útil (`workArea`).
  - **2 janelas**: dividem a tela horizontalmente lado a lado (`50% | 50%`).
  - **Nova janela (estilo Niri)**: é inserida imediatamente à direita da janela focada; caso o workspace já tenha 2 janelas, as janelas seguintes são deslocadas uma posição para a direita através dos próximos workspaces horizontais (criando um novo workspace ao final quando necessário).
- **Ênfase de foco nativa**: borda de `6px` com a cor de destaque do sistema (`-st-accent-color`).
- **Acesso Rápido**: toggle para ativar/pausar o tiling e indicador simbólico no painel superior.
- **Restauração limpa**: atalhos conflitantes do GNOME (`<Super>Left/Right`, `<Super>h`, `<Super>l`, `<Super><Shift>Left/Right`, `<Super>m`) são salvos em GSettings ao ativar e restaurados integralmente ao pausar ou desativar a extensão.

## Atalhos Padrão (Alinhados ao COSMIC)

| Ação | Atalho |
| :--- | :--- |
| Focar janela esquerda / direita (atravessa workspaces) | `Super + Left` / `Super + H` e `Super + Right` / `Super + L` |
| Trocar posição esquerda / direita (atravessa workspaces) | `Super + Shift + Left` / `H` e `Super + Shift + Right` / `L` |
| Navegar entre Workspaces Horizontais | `Super + Ctrl + Left` / `H` e `Super + Ctrl + Right` / `L` |
| Mover janela para Workspace Esquerda / Direita | `Super + Ctrl + Shift + Left` / `H` e `Super + Ctrl + Shift + Right` / `L` |
| Alternar Monocle (100% ↔ 50/50) | `Super + M` |
| Fechar janela focada | `Super + Q` |
| Pausar / Retomar Auto-Tiling | `Super + Y` |
| Alternar janela atual como Floating | `Super + G` |

## Desenvolvimento e Validação

```bash
make setup          # Instala ESLint localmente (apenas na primeira vez)
make schemas        # Valida e compila schema GSettings (--strict)
make lint           # Executa ESLint (Flat Config GJS / GNOME Shell)
make test           # Executa testes unitários e contrato em GJS 1.90
make pack           # Gera dist/telhas@jpfdantas.dev.br.shell-extension.zip
make install-local  # Instala na sessão local (~/.local/share/gnome-shell/extensions/)
```

### Teste Visual em Sessão Wayland Aninhada (`--devkit`)

```bash
dbus-run-session -- gnome-shell --devkit --wayland
```

## Licença

Distribuído sob a licença **GNU General Public License v3.0 ou posterior (`GPL-3.0-or-later`)** — consulte [LICENSE](LICENSE).
