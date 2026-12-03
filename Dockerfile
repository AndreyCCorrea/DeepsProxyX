FROM node:20-slim

WORKDIR /app

# Instalar dependências e Playwright (Chromium + deps do sistema)
COPY package*.json ./
RUN npm install && npx playwright install-deps chromium

# Copy source code
COPY src ./src
COPY .env.example .env
COPY tsconfig.json ./

# Build TypeScript
RUN npm run build

# Expor porta
EXPOSE 3000

# Comando de inicialização
CMD ["npm", "start"]
