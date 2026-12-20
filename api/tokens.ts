// Jetons d'injection NestJS. Les dépendances sont toujours injectées par @Inject explicite.
export const DB = Symbol('DB');
export const INGEST_KEY = Symbol('INGEST_KEY');
export const DEMO_TODAY = Symbol('DEMO_TODAY');
export const OPS = Symbol('OPS');
