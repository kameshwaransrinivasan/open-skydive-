/**
 * Apps and sites SPIDY may open early, by the name people say (nothing is sent, deleted or paid by opening them).
 * A leaf module of data only: the safety gate (agent/decide.ts) and the voice intent rules (voice/intent.ts) both read it,
 * so neither has to import the other (this removed the decide.ts <-> voice/intent.ts import cycle).
 */
/** Apps opened early by name (nothing sent, deleted or paid). Keys are what people say; values the name `open` gets. */
export const EARLY_APPS: Record<string, string> = {
  chrome: 'Chrome', 'google chrome': 'Chrome', kurom: 'Chrome', 'குரோம்': 'Chrome', 'கூகுள் குரோம்': 'Chrome', edge: 'Edge', 'microsoft edge': 'Edge', firefox: 'Firefox',
  notepad: 'Notepad', 'நோட்பேட்': 'Notepad', explorer: 'File Explorer', 'file explorer': 'File Explorer', 'files': 'File Explorer', calculator: 'Calculator', calc: 'Calculator',
  settings: 'Settings', 'vs code': 'Visual Studio Code', vscode: 'Visual Studio Code', 'visual studio code': 'Visual Studio Code', paint: 'Paint', 'ms paint': 'Paint',
  word: 'Word', excel: 'Excel', powerpoint: 'PowerPoint', spotify: 'Spotify', 'task manager': 'Task Manager', 'snipping tool': 'Snipping Tool', camera: 'Camera', clock: 'Clock',
};
/** Sites opened early by name, in the browser already in use. */
export const EARLY_SITES: Record<string, string> = { youtube: 'youtube.com', 'யூடியூப்': 'youtube.com', 'யுடியூப்': 'youtube.com', google: 'google.com', 'கூகுள்': 'google.com', 'கூகிள்': 'google.com', wikipedia: 'wikipedia.org', github: 'github.com', 'google maps': 'maps.google.com', maps: 'maps.google.com', 'chatgpt': 'chatgpt.com' };
