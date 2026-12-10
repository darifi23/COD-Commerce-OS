module.exports = {
  env: { node: true, es2022: true },
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  extends: ['eslint:recommended', 'prettier'],
  rules: {
    'no-console': ['warn', { allow: ['warn', 'error'] }],
    'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    'no-undef': 'error',
    eqeqeq: ['error', 'always'],
  },
  overrides: [
    {
      files: ['tests/**/*.js'],
      env: { node: true, es2022: true },
      rules: { 'no-console': 'off' },
    },
  ],
};
