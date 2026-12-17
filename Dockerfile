# syntax=docker/dockerfile:1

ARG BUN_VERSION=1.4.5
ARG PWSH_VERSION=7.7.1

FROM oven/bun:${BUN_VERSION} AS bun

FROM ubuntu:26.04

ARG TARGETARCH
ARG PWSH_VERSION=7.7.1

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
  && apt-get install --yes --no-install-recommends \
    ca-certificates \
    curl \
    fish \
    git \
    libicu-dev \
    xxd \
    zsh \
  && rm -rf /var/lib/apt/lists/*

RUN case "${TARGETARCH}" in \
    amd64) PWSH_ARCH="x64" ;; \
    arm64) PWSH_ARCH="arm64" ;; \
    *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
  esac \
  && mkdir -p /opt/microsoft/powershell/7 \
  && curl -fsSL "https://github.com/PowerShell/PowerShell/releases/download/v${PWSH_VERSION}/powershell-${PWSH_VERSION}-linux-${PWSH_ARCH}.tar.gz" \
    | tar -xz -C /opt/microsoft/powershell/7 \
  && chmod +x /opt/microsoft/powershell/7/pwsh \
  && ln -s /opt/microsoft/powershell/7/pwsh /usr/local/bin/pwsh \
  && pwsh --version

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx \
  && bun --version

WORKDIR /workspace

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .

CMD ["bun", "run", "check:all"]
