type HomeLayoutInput = {
  styles: string;
  mobileHeader: string;
  sidebar: string;
  views: string[];
  clientScript: string;
};

export function renderHomeLayout(input: HomeLayoutInput): string {
  return `
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Axioma</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
  <script src="https://unpkg.com/lucide@latest"></script>
  <style>
${input.styles}
  </style>
</head>
<body>
  <div class="mobile-header glass">
${input.mobileHeader}
  </div>

  <div class="app-container">
    <aside id="sidebar" class="glass">
${input.sidebar}
    </aside>

    <main>
${input.views.join('\n\n')}
    </main>
  </div>

  <script>
${input.clientScript}
  </script>
</body>
</html>
  `;
}
