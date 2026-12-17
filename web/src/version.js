/**
 * 应用版本与品牌信息（前端展示）
 * 与 server/package.json、web/package.json、src-tauri/tauri.conf.json 中的 version 保持一致。
 * 修改版本时请同步更新以上文件。
 *
 * 品牌命名规范：
 *   产品在所有文档、界面、安装包、日志与通知中统一使用完整名称「零界零信任WebVPN」。
 *   "零"取自零信任（Never Trust, Always Verify），"界"指网络访问边界：
 *   产品以应用级零信任重建访问边界，取代传统 VPN 全网打通的粗放模式。
 *   后缀"零信任WebVPN"直接说明产品形态，确保一眼看懂用途。
 *   不再使用简称"零界"或英文名作为面向用户的品牌展示。
 */

/** 品牌完整名（所有界面与文档统一使用） */
export const PRODUCT_NAME = '零界零信任WebVPN';
/** 兼容旧代码引用：中文品牌名即完整产品名 */
export const BRAND_NAME_CN = PRODUCT_NAME;
/** 产品类别：明确告诉用户这是什么软件 */
export const PRODUCT_CATEGORY = '零信任 WebVPN 应用门户';
/** 完整产品名：用于站点名称、安装包与窗口标题 */
export const PRODUCT_DISPLAY = PRODUCT_NAME;
/** 品牌标语 */
export const BRAND_SLUGAN = '以零信任重建访问边界';

export const VERSION = '2.2.0';
export const EDITION = '企业增强版';
export const BUILD_DATE = '2026-12-17';

export const VERSION_LABEL = `v${VERSION}`;
/** 简短标签：用于左上角品牌旁 */
export const VERSION_SHORT = `${VERSION_LABEL} · ${EDITION}`;
/** 完整标签：用于页脚 */
export const VERSION_FULL = `${PRODUCT_DISPLAY} · ${PRODUCT_CATEGORY} ${VERSION_LABEL} · ${EDITION} · Build ${BUILD_DATE}`;

export default VERSION;
