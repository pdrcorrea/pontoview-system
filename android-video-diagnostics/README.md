# PontoView Diagnóstico 1.0

Aplicativo Android TV **separado** do telas. e do Render Lab. Não usa conta,
vinculação, Drive, Supabase ou playlists; os resultados ficam apenas no aparelho.
A origem https://tv.pontoview.com.br/ é empregada apenas no teste independente
de incorporação oficial do YouTube; o restante do app funciona offline.

O GitHub Actions gera um padrão colorido de testes de 12s (720p, H.264 baseline,
YUV420p, AAC) com tom de volume baixo, e incorpora em res/raw/diagnostic.mp4.
O aplicativo usa o mesmo arquivo nos ensaios:

1. MediaPlayer Android + SurfaceView
2. Media3 + SurfaceView
3. Media3 + TextureView
4. Media3 + TextureView, somente codecs de vídeo marcados como software
5. MP4 HTML5 no WebView, layout simples
6. O mesmo WebView com animação/transform do player PontoView
7. YouTube incorporado via IFrame API (requer internet; erro de embed é inconclusivo)

Somente um motor é mantido ativo por vez. O estado técnico (primeiro quadro,
posição, nome do codec quando disponível, erros do WebView/YouTube) não comprova
a imagem visível: o usuário marca o resultado observado após alguns segundos.
Use o resumo para comparar resultados; nenhuma telemetria é enviada ao backend.
