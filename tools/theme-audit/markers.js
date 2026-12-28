const path = require('path');
const { readJson, writeJson } = require('./common');
const { hasValue } = require('./registry');

const STEPS = 40;

function channel(step) {
    return (step * 6 + 5).toString(16).padStart(2, '0');
}

/** Gives every color id its own RGB value so a painted color can be traced back to its id. */
function markerColors(ids) {
    if (ids.length > STEPS * STEPS) {
        throw new Error(`Only ${STEPS * STEPS} marker colors are available but there are ${ids.length} color ids.`);
    }
    return Object.fromEntries([...ids].sort().map((id, i) =>
        [id, `#${channel(i % STEPS)}${channel(Math.floor(i / STEPS))}${channel(i * 7 % STEPS)}`]));
}

function writeMarkerTheme(config, registry, name, variant, markers) {
    const { colors } = readJson(config.themes[variant]);
    const ids = Object.keys(registry).filter(id => hasValue(registry, colors, id, variant));
    const file = path.join(config.out, 'markers', `${name}.json`);
    writeJson(file, {
        name: `Marker ${name}`,
        type: variant,
        colors: Object.fromEntries(ids.map(id => [id, markers[id]])),
        tokenColors: []
    });
    return file;
}

function invert(markers) {
    return Object.fromEntries(Object.entries(markers).map(([id, hex]) => [parseInt(hex.slice(1), 16), id]));
}

/**
 * Writes the marker themes and returns their paths along with lookups from RGB number to color id. The check theme gives
 * the same values to different ids. Overlapping colors can blend into another id's marker by chance, but not in both.
 */
function writeMarkerThemes(config, registry) {
    const markers = markerColors(Object.keys(registry));
    const ids = Object.keys(markers);
    const values = Object.values(markers).reverse();
    const checkMarkers = Object.fromEntries(ids.map((id, i) => [id, values[i]]));
    return {
        files: {
            dark: writeMarkerTheme(config, registry, 'dark', 'dark', markers),
            light: writeMarkerTheme(config, registry, 'light', 'light', markers)
        },
        checkFile: writeMarkerTheme(config, registry, 'check', 'dark', checkMarkers),
        idByColor: invert(markers),
        checkIdByColor: invert(checkMarkers)
    };
}

module.exports = { writeMarkerThemes };
