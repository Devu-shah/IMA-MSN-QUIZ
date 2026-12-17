import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'functions/**/*', 'src/**/*', 'server/**/*', 'shared/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
