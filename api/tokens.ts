// Jetons d'injection NestJS. Les dépendances sont toujours injectées par @Inject explicite.
export const SQL = Symbol('SQL');
export const INGEST_KEY = Symbol('INGEST_KEY');
