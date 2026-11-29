import { z } from "zod";

export const usernameSchema = z
  .string()
  .trim()
  .min(1, "请输入用户名")
  .max(64, "用户名长度不能超过 64 个字符")
  .refine((value) => !/[\s\x00-\x1f\x7f]/u.test(value), "用户名不能包含空格或控制字符");

export const registrationUsernameSchema = usernameSchema.refine(
  (value) => value.toLowerCase() !== "admin",
  "admin 为系统管理员保留用户名",
);
