SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help

UUID := telhas@jpfdantas.dev.br
SCHEMA_FILE := schemas/org.gnome.shell.extensions.telhas.gschema.xml
CONTAINER_CLI := $(shell command -v podman >/dev/null 2>&1 && echo podman || echo docker)
VM_IMAGE := localhost/telhas-dev:latest

.PHONY: help setup lint lint-fix schemas test pack clean vm-image vm-check install-local uninstall-local

help: ## Exibe os alvos disponíveis para a extensão Telhas
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-18s\033[0m %s\n", $$1, $$2}'

setup: ## Instala dependências locais de desenvolvimento (ESLint)
	npm install --no-fund --no-audit

lint: ## Executa ESLint com regras oficiais GJS / GNOME Shell
	npx eslint .

lint-fix: ## Corrige automaticamente problemas de formatação/lint suportados
	npx eslint . --fix

schemas: ## Compila e valida estritamente o schema GSettings
	glib-compile-schemas --strict schemas/

test: schemas ## Executa a suíte de testes ESM em GJS 1.90
	GSETTINGS_BACKEND=memory GSETTINGS_SCHEMA_DIR="$(CURDIR)/schemas" gjs -m tests/run-tests.js

pack: schemas ## Empacota a extensão (.shell-extension.zip) via gnome-extensions pack
	mkdir -p dist
	gnome-extensions pack . \
		--extra-source=lib \
		--extra-source=icons \
		--schema="$(SCHEMA_FILE)" \
		--podir=po \
		--out-dir=dist \
		--force

clean: ## Remove artefatos gerados localmente
	rm -rf dist schemas/gschemas.compiled locale

vm-image: ## Constrói imagem OCI Fedora 45 (GNOME 51 / GTK 4.24 / Adw 1.10) para Podman/Smolvm
	$(CONTAINER_CLI) build -t $(VM_IMAGE) -f Containerfile .

vm-check: ## Executa schemas, lint, testes e pack dentro do container isolado Fedora 45
	$(CONTAINER_CLI) run --rm \
		-v "$(CURDIR):/workspace:Z" \
		-w /workspace \
		$(VM_IMAGE) \
		bash -lc "make setup schemas lint test pack"

install-local: pack ## Instala o pacote gerado em ~/.local/share/gnome-shell/extensions/
	gnome-extensions install --force "dist/$(UUID).shell-extension.zip"

uninstall-local: ## Remove a extensão instalada localmente no usuário
	gnome-extensions uninstall "$(UUID)" || true
