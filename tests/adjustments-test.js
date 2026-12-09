import './untranslated.js';

import {adjustmentPanels, allAdjustments, formatAdjustmentValue} from '../src/adjustment-definitions.js';
import {AdjustmentValues} from '../src/adjustment-values.js';
import {adjustmentCategories} from '../src/adjustment-categories.js';
import {assert, runTestsAndExit, test} from './harness.js';

function definitionNamed(name) {
    return allAdjustments().find(definition => definition.name === name);
}

function recordChanges(adjustmentValues) {
    const changes = [];
    adjustmentValues.connect('changed', (_values, name, value) => changes.push(`${name}=${value}`));
    return changes;
}

test('every adjustment has a unique name', () => {
    const names = allAdjustments().map(definition => definition.name);
    const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
    assert(duplicates.length === 0, `duplicated: ${duplicates}`);
});

test('every default lies inside its range', () => {
    const outside = allAdjustments()
        .filter(definition => definition.defaultValue < definition.minimum || definition.defaultValue > definition.maximum);
    assert(outside.length === 0, `outside their range: ${outside.map(definition => definition.name)}`);
});

test('every panel belongs to a category', () => {
    const categoryNames = adjustmentCategories.map(category => category.name);
    const orphans = Object.keys(adjustmentPanels).filter(panelName => !categoryNames.includes(panelName));
    assert(orphans.length === 0, `panels without a category: ${orphans}`);
});

test('the requested adjustments are all there', () => {
    const expected = [
        'straighten',
        'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
        'temperature', 'tint', 'vibrance', 'saturation',
        'texture', 'clarity', 'dehaze',
        'vignette_amount', 'vignette_midpoint', 'vignette_feather', 'vignette_roundness',
        'grain_amount', 'grain_size', 'grain_roughness',
        'sharpening_amount', 'sharpening_radius', 'sharpening_detail', 'sharpening_threshold',
        'noise_reduction_amount', 'noise_reduction_detail', 'noise_reduction_contrast',
        'color_noise_reduction_amount', 'color_noise_reduction_detail', 'color_noise_reduction_smoothness',
    ];
    const names = allAdjustments().map(definition => definition.name);
    assert(names.join() === expected.join(), `got ${names}`);
});

test('every value starts at its default', () => {
    const adjustmentValues = new AdjustmentValues();
    assert(adjustmentValues.get('exposure') === 0, 'exposure does not start at 0');
    assert(adjustmentValues.get('vignette_midpoint') === 50, 'the vignette midpoint does not start at 50');
});

test('values are clamped to their range and rounded to their precision', () => {
    const adjustmentValues = new AdjustmentValues();
    adjustmentValues.set('exposure', 1.23456);
    adjustmentValues.set('contrast', 250);
    adjustmentValues.set('shadows', -12.6);
    assert(adjustmentValues.get('exposure') === 1.23, `exposure is ${adjustmentValues.get('exposure')}`);
    assert(adjustmentValues.get('contrast') === 100, `contrast is ${adjustmentValues.get('contrast')}`);
    assert(adjustmentValues.get('shadows') === -13, `shadows are ${adjustmentValues.get('shadows')}`);
});

test('changed is emitted once per actual change', () => {
    const adjustmentValues = new AdjustmentValues();
    const changes = recordChanges(adjustmentValues);
    adjustmentValues.set('contrast', 10);
    adjustmentValues.set('contrast', 10.2);
    adjustmentValues.set('contrast', 11);
    assert(changes.join() === 'contrast=10,contrast=11', `changes: ${changes}`);
});

test('resetting puts back the defaults', () => {
    const adjustmentValues = new AdjustmentValues();
    adjustmentValues.set('grain_size', 80);
    adjustmentValues.set('tint', -40);
    adjustmentValues.reset('grain_size');
    assert(adjustmentValues.get('grain_size') === 25, `grain size is ${adjustmentValues.get('grain_size')}`);
    adjustmentValues.resetAll();
    assert(adjustmentValues.get('tint') === 0, `tint is ${adjustmentValues.get('tint')}`);
});

test('an unknown adjustment is refused', () => {
    const adjustmentValues = new AdjustmentValues();
    let refused = false;
    try {
        adjustmentValues.set('sparkle', 1);
    } catch {
        refused = true;
    }
    assert(refused, 'setting an unknown adjustment was accepted');
});

test('values are written with sign, decimals and unit', () => {
    const formatted = [
        formatAdjustmentValue(definitionNamed('exposure'), 0.5),
        formatAdjustmentValue(definitionNamed('exposure'), -3.25),
        formatAdjustmentValue(definitionNamed('exposure'), 0),
        formatAdjustmentValue(definitionNamed('contrast'), -12),
        formatAdjustmentValue(definitionNamed('sharpening_radius'), 1),
        formatAdjustmentValue(definitionNamed('vignette_midpoint'), 50),
        formatAdjustmentValue(definitionNamed('straighten'), -2.5),
    ];
    const expected = ['+0.50 EV', '−3.25 EV', '0.00 EV', '−12', '1.0 px', '50', '−2.5°'];
    assert(formatted.join('|') === expected.join('|'), `got ${formatted.join('|')}`);
});

runTestsAndExit();
