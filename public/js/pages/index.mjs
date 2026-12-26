// Every page, in navigation order. A page with `nav` appears in the sidebar; the others are reached by links.
import activity from './activity.mjs';
import alerts from './alerts.mjs';
import connect from './connect.mjs';
import glossary from './glossary.mjs';
import guide from './guide.mjs';
import kit from './kit.mjs';
import lessons from './lessons.mjs';
import overview from './overview.mjs';
import resident from './resident.mjs';
import residents from './residents.mjs';
import settings from './settings.mjs';
import tasks from './tasks.mjs';
import world from './world.mjs';
import worlds from './worlds.mjs';

export const pages = [overview, worlds, world, residents, resident, lessons, tasks, connect, alerts, activity, settings, guide, glossary, kit];
