import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'src/**/*', 'shared/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
