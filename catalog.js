window.STAGE_ID = 'colors-shapes';
window.STAGE_TITLE = 'Shape Studio';
window.SHAPE_STUDIO = true;
window.STAGE_CATEGORIES = [{ id: 'shapes', label: 'Geometric shapes', icon: '⬡', color: '#3786e8' }];
window.SHAPE_COLORS = [
  { name: 'Blue', value: '#3786e8' }, { name: 'Red', value: '#ef4444' },
  { name: 'Yellow', value: '#f5c518' }, { name: 'Green', value: '#22a45a' },
  { name: 'Purple', value: '#9b51e0' }, { name: 'Orange', value: '#f28c28' },
  { name: 'Pink', value: '#ec4899' }, { name: 'Black', value: '#252525' }
];

const shapePaths = {
  circle: '<circle cx="50" cy="50" r="43"/>',
  triangle: '<polygon points="50,5 96,91 4,91"/>',
  square: '<rect x="8" y="8" width="84" height="84"/>',
  rectangle: '<rect x="4" y="23" width="92" height="54"/>',
  diamond: '<polygon points="50,3 97,50 50,97 3,50"/>',
  oval: '<ellipse cx="50" cy="50" rx="47" ry="31"/>',
  star: '<polygon points="50,2 61,36 97,36 68,57 79,93 50,71 21,93 32,57 3,36 39,36"/>',
  heart: '<path d="M50 90 12 53C-7 32 8 5 30 8c10 1 17 8 20 17 5-10 13-17 24-17 22 0 34 27 15 46Z"/>',
};

window.shapeSvg = function shapeSvg(shape, color) {
  const geometry = shapePaths[shape] || shapePaths.circle;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${geometry.replace('/>', ` fill="${color}" stroke="#263238" stroke-width="2" stroke-linejoin="round"/>`)}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};

window.CARD_CATALOG = Object.keys(shapePaths).map((shape) => ({
  name: shape[0].toUpperCase() + shape.slice(1), category: 'shapes', shape,
  src: window.shapeSvg(shape, '#3786e8')
}));
