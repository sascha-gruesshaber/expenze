import { createFileRoute } from '@tanstack/react-router';
import { useState, useCallback } from 'react';
import { useTransactions, useCategoryList } from '../api/hooks';
import { FilterBar } from '../components/transactions/FilterBar';
import { CategoryTrendChart } from '../components/transactions/CategoryTrendChart';
import { TransactionTable, type TransactionSortDir, type TransactionSortField } from '../components/transactions/TransactionTable';
import { useFilters } from '../lib/filterContext';

export const Route = createFileRoute('/transactions')({
  component: TransactionsPage,
});

function TransactionsPage() {
  const { filters: globalFilters } = useFilters();
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState('');
  const [category, setCategory] = useState('');
  const [sortBy, setSortBy] = useState<TransactionSortField>('date');
  const [sortDir, setSortDir] = useState<TransactionSortDir>('desc');

  const txFilters = {
    ...globalFilters,
    search,
    direction,
    category,
    sortBy,
    sortDir,
    limit: '200',
  };

  const { data: transactions = [] } = useTransactions(txFilters);
  const { data: categoryList = [] } = useCategoryList();

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
  }, []);

  const handleSortChange = useCallback((field: TransactionSortField) => {
    if (field === sortBy) {
      setSortDir((current) => current === 'asc' ? 'desc' : 'asc');
      return;
    }
    setSortBy(field);
    setSortDir(field === 'amount' ? 'desc' : 'asc');
  }, [sortBy]);

  const chartFilters = {
    year: globalFilters.year,
    account: globalFilters.account,
    dateFrom: globalFilters.dateFrom,
    dateTo: globalFilters.dateTo,
  };

  return (
    <>
      <FilterBar
        search={search}
        direction={direction}
        category={category}
        categories={categoryList}
        count={transactions.length}
        onSearchChange={handleSearch}
        onDirectionChange={setDirection}
        onCategoryChange={setCategory}
      />
      {category && (
        <CategoryTrendChart
          category={category}
          direction={direction}
          filters={chartFilters}
        />
      )}
      <div className="bg-surface rounded-2xl shadow-card overflow-hidden">
        <div className="overflow-x-auto">
          <TransactionTable
            transactions={transactions}
            sortBy={sortBy}
            sortDir={sortDir}
            onSortChange={handleSortChange}
          />
        </div>
      </div>
    </>
  );
}
