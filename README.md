# kirdaar

**Free: which classic characters can you use in AI films and ads?** 51 public-domain characters checked for
copyright and trademark, the looks to avoid, and 21 you should never use:
[kirdaar-studio.netlify.app/free](https://kirdaar-studio.netlify.app/free/) ·
[JSON](https://kirdaar-studio.netlify.app/free/characters.json) ·
[full research](studio/docs/cast-clearance.md). CC BY 4.0, credit Kirdaar. Research, not legal advice.

Kirdaar also runs a free MCP server for agents: `https://kirdaar-studio.netlify.app/mcp`
(find a character for a brief, check a licence). Star the repo if it helps.

[![Netlify Status](https://api.netlify.com/api/v1/badges/c12c20ec-3fbe-4c9e-97cc-466570df8e89/deploy-status)](https://app.netlify.com/projects/kirdaar-studio/deploys)

Static site: `public/`, deployed by Netlify on every push to `main`.
Backend: one Docker image on Railway (`Dockerfile`): the studio (`studio/`, Node) in front and the Kirdaar API
(`backend/`, Python) behind it. Setup, variables and tests: [studio/README.md](studio/README.md).
