import * as migration_20261221_185247_initial from './20261221_185247_initial';

export const migrations = [
  {
    up: migration_20261221_185247_initial.up,
    down: migration_20261221_185247_initial.down,
    name: '20261221_185247_initial'
  },
];
