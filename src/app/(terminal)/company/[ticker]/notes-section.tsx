"use client";

import { useState } from "react";
import { App, Button, Card, Empty, Input, Tag, Typography } from "antd";
import { CopyOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import type { CompanyData, CompanyProfileSummary } from "./report-types";

const { Text } = Typography;

export default function NotesSection({
  companyId,
  timeline,
  profile,
  isConsistent,
  onReload,
}: {
  companyId: string;
  timeline: CompanyData["timeline"];
  profile: CompanyProfileSummary | null;
  isConsistent: boolean;
  onReload: () => void;
}) {
  const [noteDate, setNoteDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [noteContent, setNoteContent] = useState("");
  const { message } = App.useApp();

  const addNote = async () => {
    if (!noteContent.trim()) {
      message.warning("请填写记录内容");
      return;
    }
    const res = await fetch(`/api/companies/${companyId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: noteDate, content: noteContent }),
    });
    if (res.ok) {
      message.success("已添加记录");
      setNoteContent("");
      onReload();
    } else {
      message.error("添加失败");
    }
  };

  const deleteNote = async (noteId: string) => {
    const res = await fetch(`/api/companies/${companyId}/notes/${noteId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      message.success("已删除");
      onReload();
    } else {
      message.error("删除失败");
    }
  };

  const copyPrompt = (text: string) => {
    navigator.clipboard.writeText(text).then(() => message.success("已复制提示词"));
  };

  return (
    <>
      {profile && (
        <Card
          title="公司画像（规则引擎自动生成）"
          extra={<Tag color="gold">v6.5 · 保存即刷新，脱机可用</Tag>}
          className="mb-4"
        >
          <div className="space-y-2">
            <p><Text strong>定位：</Text>{profile.positioning}</p>
            <p><Text strong>躯体：</Text>{profile.body}</p>
            <p><Text strong>市场在赌：</Text>{profile.marketBet}</p>
            <p><Text strong>模型在说：</Text>{profile.modelSays}</p>
            <p><Text strong>校验灯：</Text><span className={isConsistent ? "txt-pos" : "txt-neg"}>{profile.check}</span></p>
          </div>
          <Button
            type="primary"
            icon={<CopyOutlined />}
            className="mt-3"
            onClick={() =>
              copyPrompt(
                `你是一位资深卖方分析师。请基于以下公司画像，输出一份 300 字的大白话深度画像：\n定位：${profile.positioning}\n躯体：${profile.body}\n市场在赌：${profile.marketBet}\n模型在说：${profile.modelSays}`,
              )
            }
          >
            复制 Kimi 深度画像提示词
          </Button>
        </Card>
      )}

      <Card
        title="复盘记录"
        extra={`共 ${timeline?.length ?? 0} 条 · 可追加/删除`}
        className="mb-4"
      >
        <div className="mb-4 flex gap-2 flex-wrap">
          <Input type="date" value={noteDate} onChange={(e) => setNoteDate(e.target.value)} style={{ width: 160 }} />
          <Input.TextArea
            rows={2}
            placeholder="例：本次把终局利润从X上调到Y，原因是…；最大的担忧是…；下次验证点：…"
            value={noteContent}
            onChange={(e) => setNoteContent(e.target.value)}
            style={{ flex: "1 1 180px", minWidth: 0 }}
            maxLength={2000}
            showCount
          />
          <Button type="primary" icon={<PlusOutlined />} onClick={addNote}>
            添加标注
          </Button>
        </div>
        {timeline?.length ? (
          <div className="space-y-3">
            {timeline.map((n) => (
              <div key={n.id} className="flex justify-between rounded-md border border-terminal-line bg-terminal-canvas p-3">
                <div>
                  <div className="text-xs text-terminal-muted">{new Date(n.date).toLocaleDateString()}</div>
                  <div className="mt-1">{n.content}</div>
                </div>
                <Button size="small" danger icon={<DeleteOutlined />} onClick={() => deleteNote(n.id)} />
              </div>
            ))}
          </div>
        ) : (
          <Empty description="暂无标注 — 第一条人文画像，从写下今天的判断开始。" />
        )}
      </Card>
    </>
  );
}
