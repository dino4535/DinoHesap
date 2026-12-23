FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Testlerde kullanılan LocalDB sürücüsü (msnodesqlv8) burada derlenmesin.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
EXPOSE 3001
CMD ["node", "dist/index.js"]

