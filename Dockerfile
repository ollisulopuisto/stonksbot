FROM node:22-slim
LABEL org.opencontainers.image.source="https://github.com/ollisulopuisto/stonksbot" \
      org.opencontainers.image.description="Stonksbot Slack quote bot (personal use, no keys inside)"
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY data ./data
COPY fixtures ./fixtures
# Tokens and keys come from the environment at run time, never from the image.
# STONKSBOT_STATE_DIR must point at a mounted volume the node user can write.
USER node
CMD ["node", "src/slack.js"]
