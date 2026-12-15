// Rice-authored opt-in composition, MIT. Original business source modules retain
// upstream ownership (license UNKNOWN); inclusion does not relicense or start them.
#![recursion_limit="256"]
#![allow(dead_code)]
mod bm25;
mod cache;
mod config;
mod embedding;
mod event_log;
mod graph;
mod indexer;
mod language;
mod search;
mod source;
mod text_search;
mod tokens;
mod tools;
mod tree_sitter_lang;
mod types;
mod vector_store;
pub mod qpc;
pub(crate) mod controlled_watch;
pub(crate) mod controlled_query;
pub(crate) mod controlled_semantic_prepare;
pub(crate) mod controlled_semantic_prepare_wire;
pub(crate) mod controlled_semantic_prepare_plan;
pub(crate) mod controlled_semantic_prepare_chunks;
#[cfg(windows)]
pub(crate) mod controlled_config;
#[cfg(windows)]
pub(crate) mod controlled_config_file;
#[cfg(windows)]
pub(crate) mod controlled_log;
#[cfg(windows)]
pub(crate) mod controlled_log_route;
#[cfg(windows)]
pub(crate) mod controlled_service;
#[cfg(windows)]
pub(crate) mod controlled_host;
#[cfg(windows)]
pub(crate) mod controlled_stdio;
#[cfg(windows)]
pub(crate) mod controlled_stdio_host;
#[cfg(windows)]
pub(crate) mod controlled_stdio_driver;
#[cfg(windows)]
pub mod controlled_stdio_runtime;
