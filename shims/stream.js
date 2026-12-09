// iconv-lite 内部只在启用流式 API 时才会 require('stream')，
// 移动端不需要该功能，这里提供一个空实现供 Metro 解析依赖。
module.exports = {}
