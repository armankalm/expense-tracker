/** Всё, что нужно теме «Имперская Казна»: грузится отдельным файлом только при включении темы */
import '@fontsource/alegreya-sans/cyrillic-400.css';
import '@fontsource/alegreya-sans/latin-400.css';
import '@fontsource/alegreya-sans/cyrillic-500.css';
import '@fontsource/alegreya-sans/latin-500.css';
import '@fontsource/alegreya-sans/cyrillic-700.css';
import '@fontsource/alegreya-sans/latin-700.css';
import '@fontsource/alegreya-sans/cyrillic-800.css';
import '@fontsource/alegreya-sans/latin-800.css';
import '@fontsource/cormorant-sc/cyrillic-600.css';
import '@fontsource/cormorant-sc/latin-600.css';
import '@fontsource/cormorant-sc/cyrillic-700.css';
import '@fontsource/cormorant-sc/latin-700.css';
import '@fontsource/jetbrains-mono/cyrillic-500.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/cyrillic-700.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import './imperium.gen.css';
import { registerGameIcons } from '../lib/icons';
import { GAME_ICONS } from './game-icons';

registerGameIcons(GAME_ICONS);
