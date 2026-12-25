import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'src/**/*', 'shared/**/*', 'worker/**/*', 'vendor/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
