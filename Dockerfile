FROM node:20-slim

WORKDIR /app

# Instalar dependências
COPY package.json package-lock.json ./
RUN npm install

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
