# kirdaar
[![Netlify Status](https://api.netlify.com/api/v1/badges/c12c20ec-3fbe-4c9e-97cc-466570df8e89/deploy-status)](https://app.netlify.com/projects/kirdaar-studio/deploys)

Static site: `public/`, deployed by Netlify on every push to `main`.
Backend: one Docker image on Railway (`Dockerfile`): the studio (`studio/`, Node) in front and the Kirdaar API
(`backend/`, Python) behind it. Setup, variables and tests: [studio/README.md](studio/README.md).
