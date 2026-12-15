"use client";

import React, { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface LibraryBook {
  id: string;
  isbn: string;
  title: string;
  author: string;
  available_copies: number;
  total_copies: number;
}

interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  quantity_on_hand: number;
  unit_cost: string;
}

export function OperationsWorkspace({ roleSlug }: { roleSlug: string }) {
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [isbn, setIsbn] = useState("");
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [routeCode, setRouteCode] = useState("");
  const [routeName, setRouteName] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (roleSlug === "librarian") {
      apiRequest<LibraryBook[]>("/operations/library/books")
        .then(setBooks)
        .catch(() => setBooks([]));
    } else if (roleSlug === "hr_manager" || roleSlug === "receptionist") {
      apiRequest<InventoryItem[]>("/operations/inventory/items")
        .then(setItems)
        .catch(() => setItems([]));
    }
  }, [roleSlug]);

  async function handleAddBook(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const created = await apiRequest<LibraryBook>("/operations/library/books", {
        method: "POST",
        body: JSON.stringify({ isbn, title, author, total_copies: 3 }),
      });
      setBooks((prev) => [...prev, created]);
      setIsbn("");
      setTitle("");
      setAuthor("");
      setNotice(`Added book "${created.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add book.");
    }
  }

  async function handleAddRoute(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const created = await apiRequest<{ route_code: string }>("/operations/transport/routes", {
        method: "POST",
        body: JSON.stringify({ route_code: routeCode, route_name: routeName, monthly_fee: "50.00" }),
      });
      setRouteCode("");
      setRouteName("");
      setNotice(`Created transport route ${created.route_code}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create route.");
    }
  }

  return (
    <div className="space-y-6">
      {error ? <Alert title="Operations notice">{error}</Alert> : null}
      {notice ? (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
          {notice}
        </div>
      ) : null}

      {roleSlug === "librarian" ? (
        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Library Catalog Management</h2>
            <Badge>{books.length} titles</Badge>
          </div>
          <form onSubmit={handleAddBook} className="grid gap-3 md:grid-cols-4">
            <Input label="ISBN" value={isbn} onChange={(e) => setIsbn(e.target.value)} required />
            <Input label="Book Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
            <Input label="Author" value={author} onChange={(e) => setAuthor(e.target.value)} required />
            <div className="flex items-end">
              <Button type="submit">Add Book</Button>
            </div>
          </form>
          {books.length > 0 ? (
            <ul className="divide-y divide-slate-100 text-xs">
              {books.map((b) => (
                <li key={b.id} className="flex justify-between py-2">
                  <span className="font-semibold">
                    {b.title} — {b.author} ({b.isbn})
                  </span>
                  <Badge>
                    {b.available_copies}/{b.total_copies} avail
                  </Badge>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : roleSlug === "transport_manager" ? (
        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Transport Routes &amp; Fleet</h2>
            <Badge>Transport Operations</Badge>
          </div>
          <form onSubmit={handleAddRoute} className="grid gap-3 md:grid-cols-3">
            <Input
              label="Route Code"
              value={routeCode}
              onChange={(e) => setRouteCode(e.target.value)}
              required
            />
            <Input
              label="Route Name"
              value={routeName}
              onChange={(e) => setRouteName(e.target.value)}
              required
            />
            <div className="flex items-end">
              <Button type="submit">Create Route</Button>
            </div>
          </form>
        </Card>
      ) : (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">School Operations &amp; Inventory</h2>
            <Badge>{items.length} items</Badge>
          </div>
          {items.length === 0 ? (
            <p className="text-sm text-slate-500">
              No inventory items recorded yet. Use /api/v1/operations/inventory/items to stock assets.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {items.map((i) => (
                <li key={i.id} className="flex justify-between py-2">
                  <span className="font-semibold">
                    {i.name} ({i.sku})
                  </span>
                  <Badge>{i.quantity_on_hand} in stock</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
