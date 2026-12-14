FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Vite bakes the Clerk publishable key (public by design) into the page at build time.
ARG VITE_CLERK_PUBLISHABLE_KEY
RUN test -n "$VITE_CLERK_PUBLISHABLE_KEY" && npm run build
# ponytail: one stage, dev packages stay in the image; split into two stages if image size ever matters.
ENV NODE_ENV=production
CMD ["node", "dist-server/server/index.js"]
