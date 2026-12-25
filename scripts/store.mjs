import { dispatch } from './lib/entry.mjs';

const commands = {
  artwork: { file: 'artwork.cjs', summary: 'Extension PNG icons from src/ui/icon.svg, then the store icon and promo tiles into local/store/listing/global/' },
  capture: { file: 'capture.cjs', summary: 'Store screenshots from the built extension on the local demo page: --locale=en | --locale=zh-CN' },
  demo: { file: 'demo.cjs', summary: 'README demo video preview into local/store/readme-demo/ (--locale=en for English)' }
};

function usage() {
  return ['node scripts/store.mjs <command> [options]', '',
    ...Object.entries(commands).map(([name, command]) => `  ${name.padEnd(8)}  ${command.summary}`)].join('\n');
}

dispatch({ table: commands, folder: new URL('store/', import.meta.url), kind: 'store command', usage });
