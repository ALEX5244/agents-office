// Описания типов для Three.js живут в отдельном пакете. Ради одной комнаты его не берём.
declare module 'three';
declare module 'three/examples/jsm/*';
/** Формы персонажей: сборка вкладывает файл целиком. */
declare module '*.bin' { const bytes: Uint8Array; export default bytes; }
