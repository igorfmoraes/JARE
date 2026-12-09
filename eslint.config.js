import javascript from '@eslint/js';

const gjsGlobals = {
    ARGV: 'readonly',
    console: 'readonly',
    globalThis: 'readonly',
    imports: 'readonly',
    log: 'readonly',
    logError: 'readonly',
    pkg: 'readonly',
    print: 'readonly',
    printerr: 'readonly',
    TextDecoder: 'readonly',
    TextEncoder: 'readonly',
    _: 'readonly',
    C_: 'readonly',
    N_: 'readonly',
};

const translationFunctionNames = ['_', 'C_', 'N_'];

export default [
    {
        ignores: ['_build/', 'build-dir/', '.flatpak-builder/', 'node_modules/', 'target/'],
    },
    javascript.configs.recommended,
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'module',
            globals: gjsGlobals,
        },
        rules: {
            'id-length': ['error', {min: 2, properties: 'never', exceptions: translationFunctionNames}],
            'max-depth': ['error', 3],
            'max-nested-callbacks': ['error', 3],
            'max-lines-per-function': ['warn', {max: 40, skipBlankLines: true, skipComments: true}],
            'max-params': ['warn', 4],
            'complexity': ['warn', 10],
            'no-else-return': ['error', {allowElseIf: false}],
            'no-lonely-if': 'error',
            'no-unused-vars': ['error', {argsIgnorePattern: '^_', varsIgnorePattern: '^_'}],
            'no-var': 'error',
            'prefer-const': 'error',
            'eqeqeq': 'error',
            'curly': ['error', 'multi-line'],
            'camelcase': ['error', {properties: 'never'}],
        },
    },
];
