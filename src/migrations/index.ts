import * as migration_20261221_185247_initial from './20261221_185247_initial';
import * as migration_20261225_185340_unique_slugs_redirects from './20261225_185340_unique_slugs_redirects';
import * as migration_20261230_130336_content_model from './20261230_130336_content_model';

export const migrations = [
  {
    up: migration_20261221_185247_initial.up,
    down: migration_20261221_185247_initial.down,
    name: '20261221_185247_initial',
  },
  {
    up: migration_20261225_185340_unique_slugs_redirects.up,
    down: migration_20261225_185340_unique_slugs_redirects.down,
    name: '20261225_185340_unique_slugs_redirects',
  },
  {
    up: migration_20261230_130336_content_model.up,
    down: migration_20261230_130336_content_model.down,
    name: '20261230_130336_content_model'
  },
];
