FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY worker/ worker/
COPY scripts/ scripts/
RUN npm run build && install -d -m 0700 -o node -g node /data
COPY controller/ controller/
COPY public/ public/
COPY supervisor.js ./
ENV NODE_ENV=production RACK_HOME=/data PORT=3080
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT).then(async r=>{if(!r.ok||!(await r.text()).includes('const setup='))process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "supervisor.js"]
