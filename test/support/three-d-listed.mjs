// 同 image-listed.mjs：三维也是 main.mjs 起来时登记的，拿页面那张格式表和模块对照的测试照样登记一份，没有台面，画不了图。登记的次序和页面那张表一致。
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import { threeDFormatOn } from '../../plugin/lib/formats/three-d.mjs';

export const withThreeD = () => registerFormat(threeDFormatOn({}, { made: {} }));
