FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Testlerde kullanılan LocalDB sürücüsü (msnodesqlv8) burada derlenmesin.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production TZ=Europe/Istanbul
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && mkdir uploads && chown node uploads
COPY --from=build /app/dist ./dist
COPY kurulum.mjs sihirbaz.mjs ./
USER node
EXPOSE 3001
CMD ["node", "dist/index.js"]
