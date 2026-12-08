-- A gateway adatbázisa a POSTGRES_DB (gateway). A pgvector bővítmény a 2. körben
-- jövő szemantikus cache-hez és a LibreChat RAG-szolgáltatásához kell.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE DATABASE rag;
\c rag
CREATE EXTENSION IF NOT EXISTS vector;
