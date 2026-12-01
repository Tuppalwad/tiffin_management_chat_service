FROM node:20-alpine

RUN apk add --no-cache curl tzdata
ENV TZ=Asia/Kolkata

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

ENV NODE_ENV=production
ENV PORT=5002

EXPOSE 5002

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:5002/health || exit 1

CMD ["node", "index.js"]
