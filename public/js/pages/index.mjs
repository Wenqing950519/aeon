// Every page, in navigation order. A page with `nav` appears in the sidebar; the others are reached by links.
import { isResearch } from '../space.mjs';
import activity from './activity.mjs';
import alerts from './alerts.mjs';
import connect from './connect.mjs';
import experiments from './experiments.mjs';
import glossary from './glossary.mjs';
import guide from './guide.mjs';
import kit from './kit.mjs';
import lessons from './lessons.mjs';
import library from './library.mjs';
import life from './life.mjs';
import overview from './overview.mjs';
import resident from './resident.mjs';
import residents from './residents.mjs';
import settings from './settings.mjs';
import tasks from './tasks.mjs';
import world from './world.mjs';
import worldReport from './world-report.mjs';
import worlds from './worlds.mjs';

export const pages = [life, residents, resident, ...(isResearch ? [] : [library]), worlds, world, worldReport, tasks, overview, experiments, lessons, alerts, activity, connect, settings, guide, glossary, kit];
