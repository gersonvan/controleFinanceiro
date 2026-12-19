import type { MetadataRoute } from "next";

// App instalável (Chrome no Android: "Instalar app"). O arquivo e os ícones
// ficam fora do login (src/proxy.ts): o navegador os busca sem a sessão.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Prumo — Controle Financeiro",
    short_name: "Prumo",
    description: "Seu controle financeiro pessoal",
    lang: "pt-BR",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#ffffff",
    icons: [
      { src: "/icones/prumo-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icones/prumo-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icones/prumo-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Anotar gasto", short_name: "Anotar", url: "/anotar", icons: [{ src: "/icones/anotar-96.png", sizes: "96x96", type: "image/png" }] },
      { name: "Lançamentos", url: "/lancamentos" },
    ],
  };
}
